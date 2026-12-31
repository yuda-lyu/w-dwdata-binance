import fs from 'fs'
import path from 'path'
import Decimal from 'decimal.js'
import get from 'lodash-es/get.js'
import map from 'lodash-es/map.js'
import split from 'lodash-es/split.js'
import trim from 'lodash-es/trim.js'
import join from 'lodash-es/join.js'
import sep from 'wsemi/src/sep.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import { getIntervals, ANCHOR_SEC } from './intervals.mjs'
import { ensureFolder } from './folders.mjs'
import { isDataFile, statDataFile, readDataFile } from './fileState.mjs'
import { openGapStore } from './gaps.mjs'
import { ms2time, ms2tag, time2ms } from './timeZone.mjs'
import isKlineNum from './klineNum.mjs'


let H = 3600 * 1000

let mod = (x, m) => ((x % m) + m) % m

//D, 十進位運算(精確, 不經浮點): 有效位數1000遠大於任何價量之位數, 加總不捨入; 輸出恆不用指數寫法
let D = Decimal.clone({ precision: 1000, rounding: Decimal.ROUND_DOWN, toExpNeg: -9e15, toExpPos: 9e15 })

//EXP_MIN, 計小數位數時指數之下限: 通過isKlineNum之值中, 指數更小者只可能為0(如'0E-999999999'), 不限則為一個0補出巨大之字串
let EXP_MIN = -1000

//scaleOf, 十進位數字字串(可為科學記號)寫成非指數寫法時之小數位數: 尾數之小數位數減指數, 不小於0
let scaleOf = (s) => {
    let k = s.search(/e/i)
    let m = k < 0 ? s : s.slice(0, k)
    let e = k < 0 ? 0 : Math.max(Number(s.slice(k + 1)), EXP_MIN)
    let i = m.indexOf('.')
    return Math.max((i < 0 ? 0 : m.length - i - 1) - e, 0)
}

//decSum, 十進位字串加總, 小數位數取各值之最大者; 和為0者不帶負號
let decSum = (ss) => {
    let v = new D(0)
    let scale = 0
    for (let s of ss) {
        v = v.plus(s)
        scale = Math.max(scale, scaleOf(s))
    }
    return (v.isZero() ? v.abs() : v).toFixed(scale)
}

//decCmp, 十進位字串比較
let decCmp = (a, b) => new D(a).cmp(b)

//COLS_NUM, 數值欄之位置(開高低收、量、成交額、筆數、主動買入量與額)
let COLS_NUM = [1, 2, 3, 4, 5, 7, 8, 9, 10]

//cellOf, 基底一列第i欄之內容: 數值欄只去分隔', '所帶之一個空白, 另帶之空白留給isKlineNum判為不合格(同下載); 其餘欄去前後空白
let cellOf = (c, i) => (COLS_NUM.includes(i) ? c.replace(/^ /, '') : trim(c))

//mergeRows, 合併基底各根: 開=首根之開、高=最高、低=最低、收=末根之收, 量、成交額、筆數、主動買入量與額=加總, 開始時間=首根之開始時間, 結束時間=末根之結束時間
let mergeRows = (rows) => {
    let first = rows[0]
    let last = rows[rows.length - 1]
    let hi = first[2]
    let lo = first[3]
    for (let r of rows) {
        if (decCmp(r[2], hi) > 0) {
            hi = r[2]
        }
        if (decCmp(r[3], lo) < 0) {
            lo = r[3]
        }
    }
    let sumOf = (i) => decSum(map(rows, (r) => r[i]))
    return [
        first[0],
        first[1],
        hi,
        lo,
        last[4],
        sumOf(5),
        last[6],
        sumOf(7),
        sumOf(8),
        sumOf(9),
        sumOf(10),
    ]
}


/**
 * 將基底週期之分段檔合併為目標週期之分段檔，各根以timeZone(固定偏移)之界線起訖，供saveData於合併時使用。
 * 目標之分段同目標週期鍵之分段(自dayStart 00:00起每段hourInterval小時)；分段檔不存在、根數少於該段應有根數、為最新分段、或所需之基底分段檔之修改時間晚於該分段檔者重算，其餘沿用(以外部方式改動基底分段檔而未令其修改時間晚於合併分段檔者不會重算，刪除該合併分段檔即可強制重算)。
 * 某目標根之基底各根須齊全且皆已定稿(基底所在分段檔之修改時間不早於該基底根之名目收棒加寬限)，否則不輸出該根並記入missing：reason為'open'(目標根尚未收棒加寬限)、'gap'(基底根缺漏)、'invalidBase'(基底根之數值欄不合格，判定同下載，見isKlineNum)或'notFinal'(基底根擷取於其收棒前)；早於最早一根基底資料之目標根不列入(上市前)，但缺之基底根所在之分段本次請求失敗者列入(不能當成上市前；該失敗為有效觀察而已有紀錄者亦然)。
 * 讀不到基底分段檔、既有之合併分段檔(權限、占用、開檔數過多等；與檔案不存在分開)即拋固定訊息'failed to read the state of a data file'(狀態)或'failed to read a data file'(內容)，未給opt.gapStore而讀不到基底資料夾之紀錄檔者拋'failed to read the gap record file'(皆不帶路徑，系統錯誤碼設於err.code)：不當成缺漏而以較少之根重寫合併檔；已寫成之較早合併檔保留，下次依上述規則重算。
 *
 * @function aggregateData
 * @param {Object} opt - 設定參數
 * @param {String} opt.fdBase - 基底週期之分段檔資料夾
 * @param {String} opt.fdAgg - 合併序列之分段檔資料夾
 * @param {Object} opt.plan - getIntervalPlan之回傳(mode須為'aggregate')
 * @param {String} opt.timeZone - 時區
 * @param {String} opt.dayStart - 抓取起始日
 * @param {Integer} opt.timeGrace - 名目收棒後之寬限毫秒數
 * @param {Array} [opt.failedBase=[]] - 本次請求失敗之基底分段(tag)，其缺之根之成因為'unobserved'
 * @param {Object} [opt.gapStore] - 基底資料夾之紀錄(openGapStore之回傳；saveData已讀入者，不重讀)，未給時於第一次需要才讀基底資料夾之紀錄檔'_gaps.json'
 * @param {Boolean} [opt.useShowLog=false] - 是否顯示log
 * @returns {Object} 回傳物件 { segments, missing, timeLast, timeKeep }，segments為本次重算之分段 [{ tag, n }]，missing為未輸出之目標根 [{ time, have, need, reason }]，reason為'gap'者於缺之基底根有紀錄或其分段本次失敗時另含 cause、causes(各成因之根數)與(含暫無數據者)validCount、firstValid，成因依基底資料夾之紀錄檔('_gaps.json')與failedBase判定(最嚴者：'unobserved' > 'unknown' > 'pending' > 'nodata')，全為'unknown'時不附；早於最早一根基底資料之目標根不列入，但缺之基底根所在之分段於failedBase者列入；timeLast與timeKeep為最新兩根已輸出目標根之開始時間(無則undefined)
 */
let aggregateData = (opt) => {
    let { fdBase, fdAgg, plan, timeZone, dayStart, timeGrace } = opt
    let useShowLog = get(opt, 'useShowLog') === true

    //failedBase, 本次請求失敗之基底分段(tag)
    let failedBase = get(opt, 'failedBase', [])

    let kp = getIntervals()
    let kT = kp[plan.interval]
    let kB = kp[plan.base]
    let t = plan.dataSec * 1000
    let b = kB.dataSec * 1000
    let LT = kT.hourInterval * H
    let LB = kB.hourInterval * H
    let count = plan.count

    //phase, 目標之各根起點(timeZone之界線)於UTC之相位
    let phase = get(ANCHOR_SEC, plan.interval, 0) * 1000 - plan.utcOffset * 60 * 1000

    let fmt = (ms) => ms2time(ms, timeZone)
    let tagOf = (ms) => ms2tag(ms, timeZone)
    let parseTime = (s) => time2ms(s, timeZone)

    let t0 = parseTime(`${dayStart}T00:00:00`)
    let now = Date.now()
    let kLatest = Math.floor((now - t0) / LT)

    //fdAgg, 資料夾可為目錄連結; 建不起來即拋(固定訊息)
    ensureFolder(fdAgg)

    //base, 基底分段檔之快取: j -> { exists, mtimeMs, rows(Map: 開盤ms -> 各欄) }
    let cache = new Map()
    let fpBase = (j) => `${fdBase}/${tagOf(t0 + j * LB)}.csv`
    let statBase = (j) => {
        let fp = fpBase(j)
        if (!isDataFile(fp)) {
            return null
        }
        return get(statDataFile(fp), 'mtimeMs', null)
    }
    let loadBase = (j) => {
        if (cache.has(j)) {
            return cache.get(j)
        }
        let fp = fpBase(j)
        let r = { exists: false, mtimeMs: 0, rows: new Map(), fp }
        let st = isDataFile(fp) ? statDataFile(fp) : null
        let text = st === null ? null : readDataFile(fp)
        if (text !== null) {
            r.exists = true
            r.mtimeMs = st.mtimeMs
            for (let line of split(text, /\r?\n/)) { //不用sep: 其去各列前後之空白, 分不出末欄是否帶空白
                let cols = map(split(line, ','), cellOf)
                if (cols.length >= 11) {
                    r.rows.set(parseTime(cols[0]), cols)
                }
            }
        }
        cache.set(j, r)
        return r
    }
    let jOf = (ms) => Math.floor((ms - t0) / LB)

    //failedJ, 本次請求失敗之基底分段之序號(tag換為序號)
    let failedJ = new Set(map(failedBase, (tag) => jOf(parseTime(`${tag.slice(0, 4)}-${tag.slice(4, 6)}-${tag.slice(6, 8)}T${tag.slice(8, 10)}:${tag.slice(10, 12)}:${tag.slice(12, 14)}`))))

    //causeOf, 缺之基底根之成因: 有紀錄者為其狀態('pending'暫無數據、'nodata'已標註缺根), 否則其分段本次請求失敗者為'unobserved', 其餘為'unknown'(尚未嘗試)
    let gapStore = get(opt, 'gapStore', null) //基底資料夾之紀錄(saveData已讀入者); 未給時於第一次需要才讀基底資料夾之紀錄檔(每資料夾一個'_gaps.json')
    let causeOf = (ob) => {
        if (gapStore === null) {
            gapStore = openGapStore(fdBase, { interval: plan.base, timeZone })
        }
        let j = jOf(ob)
        let tag = path.basename(loadBase(j).fp, '.csv') //loadBase已於取該根時載入(快取), 不另換算時間
        let rec = gapStore.recAt(tag, ob)
        if (rec) {
            return { cause: rec.state === 'nodata' ? 'nodata' : 'pending', rec }
        }
        if (failedJ.has(j)) {
            return { cause: 'unobserved', rec: null }
        }
        return { cause: 'unknown', rec: null }
    }

    //CAUSE_RANK, 一根目標含多種成因時取最嚴者
    let CAUSE_RANK = ['unobserved', 'unknown', 'pending', 'nodata']

    //readAgg, 讀既有之合併分段檔各列
    let readAgg = (fp) => {
        if (!isDataFile(fp)) {
            return []
        }
        return sep(readDataFile(fp), '\n') //讀取時已不存在(null)者sep回空陣列
    }

    let segments = []
    let missing = []
    let outBy = {} //k -> 各列(最新兩段, 供timeLast與timeKeep)
    let seen = false //是否已遇到基底資料, 早於最早一根基底資料之目標根不列入missing

    for (let k = 0; k <= kLatest; k++) {

        let S = t0 + k * LT
        let E = S + LT

        //opens, 本段之目標根起點
        let first = S + mod(phase - S, t)
        let opens = []
        for (let o = first; o < E; o += t) {
            opens.push(o)
        }
        let tag = tagOf(S)
        let fpAgg = `${fdAgg}/${tag}.csv`

        //是否重算
        let redo = k === kLatest || !isDataFile(fpAgg)
        let rowsOld = null
        if (!redo) {
            rowsOld = readAgg(fpAgg)
            if (rowsOld.length < opens.length) {
                redo = true
            }
        }

        //stAgg, 沿用者之狀態; 檢查後已不存在者重算
        let stAgg = redo ? null : statDataFile(fpAgg)
        redo = stAgg === null
        if (!redo) {
            let mtAgg = stAgg.mtimeMs
            let jFrom = jOf(opens[0])
            let jTo = jOf(opens[opens.length - 1] + t - 1)
            for (let j = jFrom; j <= jTo; j++) {
                let m = statBase(j)
                if (m !== null && m > mtAgg) {
                    redo = true
                    break
                }
            }
        }
        if (!redo) {
            seen = true
            if (k >= kLatest - 1) {
                outBy[k] = rowsOld
            }
            continue
        }

        //合併
        let rows = []
        for (let o of opens) {
            if (o > now) {
                break
            }
            let bs = []
            let lacks = []
            let final = true
            let valid = true
            for (let i = 0; i < count; i++) {
                let ob = o + i * b
                let fb = loadBase(jOf(ob))
                let r = fb.rows.get(ob)
                if (!r) {
                    lacks.push(ob)
                    continue
                }
                bs.push(r)
                if (fb.mtimeMs < ob + b + timeGrace) {
                    final = false
                }
                for (let c of COLS_NUM) {
                    if (!isKlineNum(r[c])) {
                        valid = false
                    }
                }
            }
            if (bs.length > 0) {
                seen = true
            }
            if (bs.length === count && final && valid) {
                rows.push(join(mergeRows(bs), ', '))
                continue
            }
            let reason = ''
            if (o + t + timeGrace > now) {
                reason = 'open'
            }
            else if (bs.length < count) {
                reason = 'gap'
            }
            else if (!valid) {
                reason = 'invalidBase'
            }
            else {
                reason = 'notFinal'
            }
            let m = {}
            let failedLead = false

            //gap, 附缺之基底根之成因: cause為最嚴者, causes為各成因之根數, 含暫無數據者另附其最少之有效觀察次數與最早之首次有效觀察時刻; 缺之基底根全為unknown(無紀錄且本次未失敗, 例: 留待下次之段、分段檔殘缺)時不附(同既有)
            if (reason === 'gap') {
                failedLead = lacks.some((ob) => failedJ.has(jOf(ob)))
                let causes = { pending: 0, nodata: 0, unobserved: 0, unknown: 0 }
                let cause = 'nodata'
                let validCount = null
                let firstValid = null
                for (let ob of lacks) {
                    let c = causeOf(ob)
                    causes[c.cause]++
                    if (CAUSE_RANK.indexOf(c.cause) < CAUSE_RANK.indexOf(cause)) {
                        cause = c.cause
                    }
                    if (c.cause === 'pending') {
                        validCount = validCount === null ? c.rec.validCount : Math.min(validCount, c.rec.validCount)
                        firstValid = firstValid === null ? c.rec.firstValid : Math.min(firstValid, c.rec.firstValid)
                    }
                }
                if (causes.unknown < lacks.length) {
                    m.cause = cause
                    m.causes = causes
                    if (causes.pending > 0) {
                        m.validCount = validCount
                        m.firstValid = new Date(firstValid).toISOString()
                    }
                }
            }

            //check, 早於最早一根基底資料之目標根不列入(上市前), 但缺之基底根所在之分段本次請求失敗者列入(不能當成上市前; 失敗為有效觀察而已有紀錄者亦然)
            if (!seen && !failedLead) {
                continue
            }
            missing.push({
                time: fmt(o),
                have: bs.length,
                need: count,
                reason,
                ...m,
            })
        }

        if (rows.length > 0) {
            //原子寫入(同夾暫存檔再改名, 行程中途結束不留半份檔), 失敗拋固定訊息(不帶路徑, 錯誤碼於err.code); 寫檔後修改時間設為現在之時刻(與基底分段檔之修改時間同一時鐘), 供下次判定基底是否較新
            chkFsResult(fsWriteTextAtomic(fpAgg, join(rows, '\n')), 'failed to write the aggregated segment file')
            try {
                fs.utimesSync(fpAgg, new Date(), new Date(Date.now()))
            }
            catch (err) {
                chkFsResult({ error: err }, 'failed to set the modification time of the aggregated segment file')
            }
            segments.push({ tag, n: rows.length })
            if (useShowLog) {
                console.log(`aggregate [${tag}] ${rows.length} rows from ${plan.base} x${count}`)
            }
        }
        if (k >= kLatest - 1) {
            outBy[k] = rows.length > 0 ? rows : readAgg(fpAgg)
        }
    }

    //timeLast, timeKeep, 最新兩根已輸出目標根之開始時間
    let tail = [...get(outBy, kLatest - 1, []), ...get(outBy, kLatest, [])]
    let gt = (l) => (l === undefined ? undefined : trim(split(l, ',')[0]))
    let timeLast = gt(tail[tail.length - 1])
    let timeKeep = gt(tail[tail.length - 2])

    return {
        segments,
        missing,
        timeLast,
        timeKeep,
    }
}


export { decSum }
export default aggregateData
