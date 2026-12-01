import fs from 'fs'
import path from 'path'
import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import size from 'lodash-es/size.js'
import isestr from 'wsemi/src/isestr.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import fsIsFolder from 'wsemi/src/fsIsFolder.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import { fetchFundingRows, getFundingHooks, logFundingFail } from './downloadFunding.mjs'
import { reDec, reRateType, fundingKey, checkStr, checkEndpoint, readTimeZone, readDayStart, readRunOpts } from './fundingCommon.mjs'
import { getReader, getNetReader } from './opts.mjs'
import { checkPathRoot, checkPathName, readFdData } from './checkPaths.mjs'


ot.extend(utc)
ot.extend(timezone)


//FUNDING_FOLDER, 資金費率之資料夾名(位於<fdData>/<name>/<type>/之下): 不是週期鍵、亦非合併之資料夾名(皆以週期鍵起首), 故與K線之各資料夾不共用(W8), 即使type相同
let FUNDING_FOLDER = 'fundingRate'

//reMonthFile, 月檔之檔名: 該月1日00:00(依timeZone)之YYYYMMDDHHmmss, 即'YYYYMM01000000.csv', MM為01~12
let reMonthFile = /^(\d{4}(?:0[1-9]|1[0-2])01000000)\.csv$/

//LIMIT_FILE_BYTES, 月檔大小之上限(每1小時結算一次之一個月約744筆, 每筆約70位元組, 約52KB), 超過者視為不合格(不讀入)
let LIMIT_FILE_BYTES = 8 * 1024 * 1024

let reTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/
let reMs = /^\d{1,16}$/

let fmtTime = (ms, timeZone) => ot.tz(ms, timeZone).format('YYYY-MM-DDTHH:mm:ss')

//monthTagOf, 某時刻所屬之月(依timeZone)之tag
let monthTagOf = (ms, timeZone) => `${ot.tz(ms, timeZone).format('YYYYMM')}01000000`

//monthBounds, 月之起訖毫秒[startMs, endMs)(依timeZone之該月1日00:00至次月1日00:00)
let monthBounds = (tag, timeZone) => {
    let y = Number(tag.slice(0, 4))
    let m = Number(tag.slice(4, 6))
    let y2 = m === 12 ? y + 1 : y
    let m2 = m === 12 ? 1 : m + 1
    let p2 = (v) => String(v).padStart(2, '0')
    return {
        startMs: ot.tz(`${y}-${p2(m)}-01T00:00:00`, timeZone).valueOf(),
        endMs: ot.tz(`${y2}-${p2(m2)}-01T00:00:00`, timeZone).valueOf(),
    }
}


/**
 * 交易所之一筆轉為月檔之一列(內部使用)：'時間字串, 毫秒, 費率, 標記價格, 費率種類'(以', '分隔，同K線分段檔)；費率與標記價格為交易所之原字串(不經浮點)，標記價格為空字串或未給、費率種類未給者為空欄。
 *
 * @function formatFundingLine
 * @param {Object} v - 交易所之一筆(已經isFundingRow檢查)
 * @param {String} timeZone - 時間字串之時區
 * @returns {String} 回傳一列
 */
let formatFundingLine = (v, timeZone) => {
    let mp = isestr(v.markPrice) ? v.markPrice : ''
    let rt = isestr(v.rateType) ? v.rateType : ''
    return [fmtTime(v.fundingTime, timeZone), v.fundingTime, v.fundingRate, mp, rt].join(', ')
}


/**
 * 讀取並檢查一個月檔(內部使用)。合格之條件：檔名為該月1日00:00之tag、不超過8MiB、至少一列；每列5欄(時間字串、毫秒、費率、標記價格、費率種類；可為CRLF換行，可有檔尾換行)，毫秒為整數、費率為十進位數字字串、標記價格為空或十進位數字字串、費率種類為空或英文字母；毫秒不遞減(同一毫秒之各列費率種類須相異)且皆在該月(依timeZone)之內；首末兩列之時間字串與其毫秒依timeZone相符(變更timeZone者不合格)。
 *
 * @function parseFundingFile
 * @param {String} fp - 月檔路徑
 * @param {String} tag - 月之tag(檔名去副檔名)
 * @param {String} timeZone - 時區
 * @returns {Object|null} 合格時回傳 { tag, lines, rows }，lines為各列(去CR)，rows為各列之 { time, timeMs, rateText, markText, rateType }；不合格或不存在時回傳null
 */
let parseFundingFile = (fp, tag, timeZone) => {
    if (!reMonthFile.test(`${tag}.csv`) || !fsIsFile(fp)) {
        return null
    }
    if (fs.statSync(fp).size > LIMIT_FILE_BYTES) {
        return null
    }
    let lines = fs.readFileSync(fp, 'utf8').split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
    if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop()
    }
    if (lines.length === 0) {
        return null
    }
    let { startMs, endMs } = monthBounds(tag, timeZone)
    let rows = []
    let prev = -Infinity
    let types = new Set() //目前時刻已出現之費率種類
    for (let line of lines) {
        let cs = line.split(',').map((s) => s.trim())
        if (cs.length !== 5) {
            return null
        }
        let [time, ms, rateText, markText, rateType] = cs
        if (!reTime.test(time) || !reMs.test(ms) || !reDec.test(rateText) || !(markText === '' || reDec.test(markText)) || !reRateType.test(rateType)) {
            return null
        }
        let timeMs = Number(ms)
        if (!Number.isSafeInteger(timeMs) || timeMs < prev || timeMs < startMs || timeMs >= endMs) {
            return null
        }
        if (timeMs !== prev) {
            types.clear()
        }
        if (types.has(rateType)) {
            return null
        }
        types.add(rateType)
        prev = timeMs
        rows.push({ time, timeMs, rateText, markText, rateType })
    }
    let first = rows[0]
    let last = rows[rows.length - 1]
    if (first.time !== fmtTime(first.timeMs, timeZone) || last.time !== fmtTime(last.timeMs, timeZone)) {
        return null
    }
    return { tag, lines, rows }
}


//listMonthTags, 資料夾內月檔之tag(遞增); 資料夾不存在時為空; 不符月檔檔名者(含暫存檔)不列
let listMonthTags = (fd) => {
    if (!fsIsFolder(fd)) {
        return []
    }
    let rs = []
    for (let n of fs.readdirSync(fd)) {
        let m = reMonthFile.exec(n)
        if (m) {
            rs.push(m[1])
        }
    }
    return rs.sort()
}


//scanFunding, 由新到舊找第一個合格之月檔為續抓之起點(cursor, 其末筆); 比它新而不合格之月檔列於invalidNewer(取完後以新內容覆蓋或刪除)
let scanFunding = (fd, timeZone) => {
    let tags = listMonthTags(fd)
    let invalidNewer = []
    for (let i = tags.length - 1; i >= 0; i--) {
        let tag = tags[i]
        let p = parseFundingFile(path.join(fd, `${tag}.csv`), tag, timeZone)
        if (p) {
            return { cursor: p.rows[p.rows.length - 1], invalidNewer }
        }
        invalidNewer.push(tag)
    }
    return { cursor: null, invalidNewer }
}


//writeAtomic, 原子寫入: 先寫暫存檔(名稱不符月檔之格式, 不會被當成月檔)再改名
let writeAtomic = (fp, text) => {
    let fpTmp = `${fp}.${process.pid}.tmp`
    try {
        fs.writeFileSync(fpTmp, text, 'utf8')
        fs.renameSync(fpTmp, fp)
    }
    catch (err) {
        if (fsIsFile(fpTmp)) {
            fs.unlinkSync(fpTmp)
        }
        throw err
    }
}


//mergeMonth, 將新取得之各筆併入月檔: 寫入前重讀該檔(同時進行之另一次呼叫可能已寫入), 既有各列原樣保留, 只加既有者所無之筆(依時刻與費率種類), 依時刻排序(同時刻者既有在前); 無新筆時不寫
//回傳 { n(寫入後之總筆數), added, lastMs(該檔末筆之時刻) }
let mergeMonth = (fd, tag, vs, timeZone) => {
    let fp = path.join(fd, `${tag}.csv`)
    let p = parseFundingFile(fp, tag, timeZone) //不合格或不存在時為null, 視為無既有各列
    let items = p ? p.rows.map((r, i) => ({ timeMs: r.timeMs, rateType: r.rateType, line: p.lines[i] })) : []
    let have = new Set(items.map((r) => fundingKey(r.timeMs, r.rateType)))
    let adds = vs.filter((v) => !have.has(fundingKey(v.fundingTime, v.rateType)))
    for (let v of adds) {
        items.push({ timeMs: v.fundingTime, line: formatFundingLine(v, timeZone) })
    }
    items.sort((a, b) => a.timeMs - b.timeMs)
    if (adds.length > 0) {
        if (!fsIsFolder(fd)) {
            fsCreateFolder(fd)
        }
        writeAtomic(fp, items.map((r) => r.line).join('\n'))
    }
    return { n: items.length, added: adds.length, lastMs: items[items.length - 1].timeMs }
}


/**
 * 下載並儲存永續合約之資金費率歷史，可自上次已存之末筆續抓(重跑不重複、不遺漏)。
 * 存於'<fdData>/<name>/<type>/fundingRate/'資料夾，每月(依opt.timeZone之該月1日00:00起)一個檔'YYYYMM01000000.csv'，每列為'時間字串, 毫秒, 費率, 標記價格, 費率種類'(費率與標記價格為交易所之原字串；標記價格為空者空欄)。資料夾名'fundingRate'不是週期鍵，故與K線之各資料夾不共用(即使type相同)。
 * 續抓：由新到舊找第一個合格之月檔(見parseFundingFile)，自其末筆之時刻(含，同一時刻之其餘費率種類不遺漏)請求至現在(無合格之月檔時自opt.dayStart之00:00起)；取得之各筆依所屬之月併入，寫入前重讀該月檔、只加既有者所無之筆(依時刻與費率種類)，以寫暫存檔再改名之方式覆寫；無新筆之月不寫(不改修改時間)。
 * 完整性(取代K線之筆數與缺根判定；結算之間隔不固定且時刻常晚於整點，無法得知應有之筆數)：各頁之各筆時刻不遞減且在請求之起訖內(否則為不合格之回應而重試)、首頁自已存之末筆時刻起(與已存者銜接)、下一頁自前一頁末筆時刻起(頁與頁之間不遺漏)、某頁不足上限即為取完(complete為true)。任一頁失敗時，已取得之各頁(自起點起連續無缺)照存、complete為false並列於failed，下次自新的末筆續抓。寫檔失敗時不再寫其後之月(免得留下中間缺月)，下次自已寫成之末筆續抓。
 * 不合格之月檔：比合格之最新月檔新者視為不存在(自合格者之末筆重抓，有新筆即覆寫)；本次取完、取得至少一筆且該月整月在請求之起點之後而無任何筆者，刪除該檔(交易所該月無資料)。較舊者不檢查(readFunding讀取時檢查並拋錯)。手動重置：刪除資料夾(下次自dayStart重抓)，或刪除自某月起之全部月檔(下次自剩餘之末筆續抓)；只刪中間之月檔不會被補回。
 * 不使用K線之缺根紀錄('_gaps.json'、pending、nodata)：資金費率之「沒有」無法與「尚未結算」或「間隔改變」區分，故不標註、不寫紀錄檔。
 * dayStart只決定首次之起點；變更timeZone時既有月檔之時間字串不符而皆不合格，取完時依新時區自dayStart重抓覆寫(早於dayStart之月檔不動；建議改用新的fdData)。
 *
 * @async
 * @function saveFunding
 * @param {String} name - 資料名稱分類，例如幣種代號(如 BTC)；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} type - 資料類型分類，例如 'funding'；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} endpoint - 資金費率端點(http或https網址)，例如 'https://fapi.binance.com/fapi/v1/fundingRate'
 * @param {String} symbol - 交易對，例如 'BTCUSDT'
 * @param {Object} [opt={}] - 可選設定參數(一般物件；undefined與null視為未給)
 * @param {*} [opt.proxy] - 已移除：給了(undefined與null以外之任何值)即拒絕，見downloadFunding
 * @param {String} [opt.dayStart='2020-01-01'] - 首次抓取之起始日(依timeZone之00:00)；已有合格之月檔者自其末筆續抓。決定資料口徑，給了而無效即拒絕
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時間字串與月檔之分月所用之時區；決定資料口徑，給了而無效即拒絕
 * @param {String} [opt.fdData='./data'] - 儲存的根資料夾路徑；決定寫入目標，給了而無效(非字串、空字串、含NUL)即拒絕
 * @param {Integer} [opt.limit=1000] - 每頁筆數(2~1000)
 * @param {Integer} [opt.timeRequestGap=3500] - 相鄰兩次請求至少相隔之毫秒數(見downloadFunding)
 * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數
 * @param {Integer} [opt.timeRetry=1000] - 重試之間隔基數(毫秒)
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限(毫秒)
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時(毫秒)
 * @param {Boolean} [opt.useShowLog=false] - 是否顯示log
 * @param {Boolean} [opt.debug=false] - 執行參數因無效而改用預設時是否輸出警告
 * @param {Function} [opt.funLog] - 警告之出口(未給用console.warn)
 * limit、timeRequestGap、retryTimes、timeRetry、timeRetryMax、timeRequest、useShowLog為執行參數，給了而無效改用預設(不拋)。
 * @returns {Promise} resolve回傳物件 { fd, timeFrom, timeLast, added, segments, complete }，fd為資料夾之絕對路徑，timeFrom為本次請求之起點(時間字串，含)，timeLast為已存之末筆之時間字串(無則undefined)，added為本次新增之筆數，segments為本次寫入之月檔 [{ tag, n, added }](n為該檔之總筆數)，complete為本次是否取完且全部寫成；未取完時另含failed [{ ts, te, kind, httpStatus, code, attempts, page }](kind為requestRows之分類或'saveError')；name、type、endpoint、symbol、opt、dayStart、timeZone、fdData無效時於任何連網、建夾、寫檔前reject
 */
let saveFunding = async (name, type, endpoint, symbol, opt = {}) => {

    //check
    checkPathName(name, 'name')
    checkPathName(type, 'type')
    checkEndpoint(endpoint)
    checkStr(symbol, 'symbol')
    let rd = getNetReader('saveFunding', opt)

    //決定資料口徑與寫入目標之選項, 給了而無效即拋(先於任何連網、建夾、寫檔)
    let dayStart = readDayStart(rd)
    let timeZone = readTimeZone(rd, dayStart)
    let fdData = readFdData(rd)

    //執行參數(給了而無效改用預設)
    let { fo, fu, useShowLog } = readRunOpts('saveFunding', rd)

    //fd
    let fd = path.resolve(fdData, name, type, FUNDING_FOLDER)

    //sc, 續抓之起點: 合格之最新月檔之末筆時刻(含), 無則dayStart之00:00
    let sc = scanFunding(fd, timeZone)
    let startMs = sc.cursor ? sc.cursor.timeMs : ot.tz(`${dayStart}T00:00:00`, timeZone).valueOf() //起點小於1者由fetchFundingRows以1送出
    let endMs = Date.now()
    let timeFrom = fmtTime(startMs, timeZone)

    if (useShowLog) {
        console.log(`get ${name} ${type} funding [${timeFrom}] -> [now] downloading...`)
    }

    //d, 分頁取得
    let d = await fetchFundingRows(endpoint, symbol, startMs, endMs, fo, fu, getFundingHooks(symbol, useShowLog))
    let failed = []
    if (!d.complete) {
        logFundingFail(symbol, d.fail)
        failed.push({ ts: fmtTime(d.fail.startTime, timeZone), te: fmtTime(endMs, timeZone), kind: d.fail.kind, httpStatus: d.fail.httpStatus, code: d.fail.code, attempts: d.fail.attempts, page: d.fail.page })
    }

    //byTag, 各筆依所屬之月分組(遞增)
    let byTag = new Map()
    for (let v of d.rows) {
        let tag = monthTagOf(v.fundingTime, timeZone)
        if (!byTag.has(tag)) {
            byTag.set(tag, [])
        }
        byTag.get(tag).push(v)
    }

    //write, 由舊到新逐月併入; 寫檔失敗即不再寫其後之月(免得留下中間缺月)
    let segments = []
    let added = 0
    let lastMs = sc.cursor ? sc.cursor.timeMs : null
    let saveError = false
    for (let tag of [...byTag.keys()].sort()) {
        let vs = byTag.get(tag)
        let r = null
        try {
            r = mergeMonth(fd, tag, vs, timeZone)
        }
        catch (err) {
            console.log(`can not save file`, path.join(fd, `${tag}.csv`), err)
            failed.push({ ts: fmtTime(vs[0].fundingTime, timeZone), te: fmtTime(endMs, timeZone), kind: 'saveError', httpStatus: null, code: null, attempts: 0, page: null })
            saveError = true
            break
        }
        if (lastMs === null || r.lastMs > lastMs) {
            lastMs = r.lastMs
        }
        if (r.added > 0) {
            added += r.added
            segments.push({ tag, n: r.n, added: r.added })
        }
    }

    //cleanup, 比合格之最新月檔新而不合格、本次無任何筆之月檔: 本次取完且全部寫成、取得至少一筆(交易所確有回答此交易對)、且整月在請求起點之後(本次已涵蓋該月)者刪除
    if (d.complete && !saveError && d.rows.length > 0) {
        for (let tag of sc.invalidNewer) {
            if (byTag.has(tag) || monthBounds(tag, timeZone).startMs < startMs) {
                continue
            }
            let fp = path.join(fd, `${tag}.csv`)
            try {
                if (parseFundingFile(fp, tag, timeZone) === null) { //同時進行之另一次呼叫可能已寫入合格之內容
                    fs.unlinkSync(fp)
                }
            }
            catch (err) {
                console.log(`can not remove file`, fp, err)
            }
        }
    }

    let complete = d.complete && !saveError
    if (useShowLog) {
        console.log(`get ${name} ${type} funding [${timeFrom}] -> [now] ${complete ? 'finish' : 'incomplete'} added[${added}]`)
    }

    let r = {
        fd,
        timeFrom,
        timeLast: lastMs === null ? undefined : fmtTime(lastMs, timeZone),
        added,
        segments,
        complete,
    }
    if (size(failed) > 0) {
        r.failed = failed
    }
    return r
}


/**
 * 讀取已存之資金費率(saveFunding之資料夾'<fdData>/<name>/<type>/fundingRate/'之各月檔)，不連網、不寫檔。
 * 逐檔檢查(見parseFundingFile；各列須在其月之內，故跨檔亦不遞減)；任一月檔不合格即拋錯(訊息含檔名；處置：刪除該檔及其後之全部月檔，再以saveFunding續抓)。
 *
 * @function readFunding
 * @param {String} fdData - 儲存的根資料夾路徑(同saveFunding之opt.fdData)；非空字串且不含NUL
 * @param {String} name - 資料名稱分類；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} type - 資料類型分類；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {Object} [opt={}] - 可選設定參數(一般物件；undefined與null視為未給)
 * @param {String} [opt.timeZone='Asia/Taipei'] - 存檔時所用之時區(同saveFunding)；給了而無效即拋
 * @returns {Array} 回傳各筆之陣列(依時刻不遞減)，各筆為 { time, timeMs, rate, rateText, markPrice, rateType }(同downloadFunding)；資料夾不存在時為空陣列；fdData、name、type、opt、timeZone無效時拋錯
 * @example
 *
 * import { readFunding } from './src/saveFunding.mjs'
 *
 * let rs = readFunding('./data', 'BTC', 'funding')
 * // => [{ time: '2020-01-01T08:00:00', timeMs: 1577836800000, rate: -0.00012359, rateText: '-0.00012359', markPrice: null, rateType: 'Regular' }, ...]
 *
 */
let readFunding = (fdData, name, type, opt = {}) => {
    checkPathRoot(fdData, 'fdData')
    checkPathName(name, 'name')
    checkPathName(type, 'type')
    let rd = getReader('readFunding', opt)
    let timeZone = readTimeZone(rd)
    let fd = path.resolve(fdData, name, type, FUNDING_FOLDER)
    let rs = []
    for (let tag of listMonthTags(fd)) {
        let p = parseFundingFile(path.join(fd, `${tag}.csv`), tag, timeZone)
        if (p === null) {
            throw new Error(`invalid funding file: ${tag}.csv`)
        }
        for (let v of p.rows) {
            rs.push({
                time: v.time,
                timeMs: v.timeMs,
                rate: Number(v.rateText),
                rateText: v.rateText,
                markPrice: v.markText === '' ? null : Number(v.markText),
                rateType: v.rateType === '' ? null : v.rateType,
            })
        }
    }
    return rs
}


export { FUNDING_FOLDER, monthTagOf, monthBounds, formatFundingLine, parseFundingFile, listMonthTags, readFunding }
export default saveFunding
