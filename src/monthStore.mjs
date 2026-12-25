import fs from 'fs'
import path from 'path'
import get from 'lodash-es/get.js'
import addMonth from 'wsemi/src/addMonth.mjs'
import istime from 'wsemi/src/istime.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import fsDeleteFileSafe from 'wsemi/src/fsDeleteFileSafe.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import { ensureFolder, nameOf } from './folders.mjs'
import { isDataFile, statDataFile, readDataFile } from './fileState.mjs'
import { ms2time, ms2tag, time2ms } from './timeZone.mjs'


//月檔之存檔(內部使用; 資金費率與metrics共用之單一實作): 每月(依timeZone之該月1日00:00起)一檔'YYYYMM01000000.csv', 每列以', '分隔且首兩欄為'時間字串, 毫秒';
//各資料之差異只在月檔之格式(store之欄數、各列其餘欄之檢查與轉換)與一筆之識別鍵(store.keyOf、store.keyOfNew), 由呼叫端以store傳入
//store: { label, cols, limitBytes, parseRow(cs, timeMs), keyOf(row), keyOfNew(v), msOfNew(v), formatLine(v, timeZone), toRecord(row, timeZone) }
//  label: 讀取時之訊息'invalid <label> file: <檔名>'; cols: 每列之欄數; limitBytes: 月檔大小之上限(超過者不合格、不讀入)
//  parseRow: 各列首兩欄(時間字串、毫秒)合格後, 檢查其餘欄並回傳該列之物件(須含time、timeMs), 不合格回傳null
//  keyOf: 月檔之一列之識別鍵; keyOfNew: 新取得之一筆之識別鍵(同一筆時兩者相同); msOfNew: 新取得之一筆之時刻(毫秒)
//  formatLine: 新取得之一筆轉為月檔之一列; toRecord: 月檔之一列轉為讀取之回傳之一筆


//reMonthFile, 月檔之檔名: 該月1日00:00(依timeZone)之YYYYMMDDHHmmss, 即'YYYYMM01000000.csv', MM為01~12
let reMonthFile = /^(\d{4}(?:0[1-9]|1[0-2])01000000)\.csv$/

let reMs = /^\d{1,16}$/

//monthTagOf, 某時刻所屬之月(依timeZone)之tag
let monthTagOf = (ms, timeZone) => `${ms2tag(ms, timeZone).slice(0, 6)}01000000`

//monthBounds, 月之起訖毫秒[startMs, endMs)(依timeZone之該月1日00:00至次月1日00:00); 9999年12月無次月(addMonth回'')時endMs為NaN
let monthBounds = (tag, timeZone) => {
    let ym = `${tag.slice(0, 4)}-${tag.slice(4, 6)}`
    return {
        startMs: time2ms(`${ym}-01T00:00:00`, timeZone),
        endMs: time2ms(`${addMonth(ym, 1)}-01T00:00:00`, timeZone),
    }
}


/**
 * 讀取並檢查一個月檔(內部使用；資金費率與metrics共用，格式由store決定)。合格之條件：檔名為該月1日00:00之tag、不超過store.limitBytes、至少一列；每列store.cols欄(以','分隔、各欄去頭尾空白；可為CRLF換行，可有檔尾換行)，首欄為時間字串'YYYY-MM-DDTHH:mm:ss'、次欄為毫秒(整數)，其餘欄經store.parseRow合格；毫秒不遞減且皆在該月(依timeZone)之內，同一毫秒之各列識別鍵(store.keyOf)須相異；首末兩列之時間字串與其毫秒依timeZone相符(變更timeZone者不合格)。
 *
 * @function parseMonthFile
 * @param {String} fp - 月檔路徑
 * @param {String} tag - 月之tag(檔名去副檔名)
 * @param {String} timeZone - 時區
 * @param {Object} store - 月檔之格式(見本檔開頭之說明)
 * @returns {Object|null} 合格時回傳 { tag, lines, rows }，lines為各列(去CR)，rows為各列經store.parseRow之物件；不存在或內容不合格時回傳null；讀不到(權限、占用等)時不回傳null，拋固定訊息'failed to read the state of a data file'(狀態)或'failed to read a data file'(內容)，不帶路徑，系統錯誤碼設於err.code
 */
let parseMonthFile = (fp, tag, timeZone, store) => {
    //null只表示不存在或內容不合格; 讀不到者拋(當成null會使續抓之起點退回、以新取得者整檔覆寫, 或刪除該檔)
    if (!reMonthFile.test(`${tag}.csv`) || !isDataFile(fp)) {
        return null
    }
    let st = statDataFile(fp)
    if (st === null || st.size > store.limitBytes) {
        return null
    }
    let text = readDataFile(fp)
    if (text === null) {
        return null
    }
    let lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
    if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop()
    }
    if (lines.length === 0) {
        return null
    }
    let { startMs, endMs } = monthBounds(tag, timeZone)
    let rows = []
    let prev = -Infinity
    let keys = new Set() //目前時刻已出現之識別鍵
    for (let line of lines) {
        let cs = line.split(',').map((s) => s.trim())
        if (cs.length !== store.cols) {
            return null
        }
        let [time, ms] = cs
        if (!istime(time) || !reMs.test(ms)) {
            return null
        }
        let timeMs = Number(ms)
        if (!Number.isSafeInteger(timeMs) || timeMs < prev || timeMs < startMs || timeMs >= endMs) {
            return null
        }
        let row = store.parseRow(cs, timeMs)
        if (row === null) {
            return null
        }
        if (timeMs !== prev) {
            keys.clear()
        }
        let k = store.keyOf(row)
        if (keys.has(k)) {
            return null
        }
        keys.add(k)
        prev = timeMs
        rows.push(row)
    }
    let first = rows[0]
    let last = rows[rows.length - 1]
    if (first.time !== ms2time(first.timeMs, timeZone) || last.time !== ms2time(last.timeMs, timeZone)) {
        return null
    }
    return { tag, lines, rows }
}


//listMonthTags, 資料夾內月檔之tag(遞增); 資料夾不存在(ENOENT)或該路徑非資料夾(ENOTDIR)時為空, 其餘列舉失敗拋固定訊息(不得當成空而從頭重抓); 不符月檔檔名者(含暫存檔)不列; 直接列舉, 故資料夾可為目錄連結
let listMonthTags = (fd) => {
    let names = []
    try {
        names = fs.readdirSync(fd)
    }
    catch (err) {
        if (['ENOENT', 'ENOTDIR'].indexOf(get(err, 'code')) < 0) {
            chkFsResult({ error: err }, 'failed to read the data folder')
        }
    }
    let rs = []
    for (let n of names) {
        let m = reMonthFile.exec(n)
        if (m) {
            rs.push(m[1])
        }
    }
    return rs.sort()
}


//scanMonths, 由新到舊找第一個合格之月檔為續抓之起點(cursor, 其末列); 比它新而不合格之月檔列於invalidNewer(取完後以新內容覆蓋或刪除); 讀不到者拋(先於任何連網), 不列為不合格
let scanMonths = (fd, timeZone, store) => {
    let tags = listMonthTags(fd)
    let invalidNewer = []
    for (let i = tags.length - 1; i >= 0; i--) {
        let tag = tags[i]
        let p = parseMonthFile(path.join(fd, `${tag}.csv`), tag, timeZone, store)
        if (p) {
            return { cursor: p.rows[p.rows.length - 1], invalidNewer }
        }
        invalidNewer.push(tag)
    }
    return { cursor: null, invalidNewer }
}


//writeAtomic, 原子寫入: wsemi之fsWriteTextAtomic先寫同夾暫存檔(名稱不符月檔之格式, 不會被當成月檔)再改名(占用類錯誤有界重試, 同步等待, 本套件為排程批次工具, 可接受); 失敗拋固定訊息(不帶路徑, 錯誤碼於err.code)
let writeAtomic = (fp, text) => {
    chkFsResult(fsWriteTextAtomic(fp, text), 'failed to write the month file')
}


//mergeMonth, 將新取得之各筆併入月檔: 寫入前重讀該檔(同時進行之另一次呼叫可能已寫入; 讀不到者拋, 不寫), 既有各列原樣保留, 只加既有者所無之筆(依識別鍵), 依時刻排序(同時刻者既有在前); 無新筆時不寫
//回傳 { n(寫入後之總筆數), added, lastMs(該檔末筆之時刻) }
let mergeMonth = (fd, tag, vs, timeZone, store) => {
    let fp = path.join(fd, `${tag}.csv`)
    let p = parseMonthFile(fp, tag, timeZone, store) //不合格或不存在時為null, 視為無既有各列
    let items = p ? p.rows.map((r, i) => ({ timeMs: r.timeMs, key: store.keyOf(r), line: p.lines[i] })) : []
    let have = new Set(items.map((r) => r.key))
    let adds = vs.filter((v) => !have.has(store.keyOfNew(v)))
    for (let v of adds) {
        items.push({ timeMs: store.msOfNew(v), line: store.formatLine(v, timeZone) })
    }
    items.sort((a, b) => a.timeMs - b.timeMs)
    if (adds.length > 0) {
        ensureFolder(fd) //資料夾可為目錄連結; 建不起來即拋(固定訊息)
        writeAtomic(fp, items.map((r) => r.line).join('\n'))
    }
    return { n: items.length, added: adds.length, lastMs: items[items.length - 1].timeMs }
}


/**
 * 把新取得之各筆依所屬之月併入月檔，並刪除已確定無資料之不合格月檔(內部使用；saveFunding與saveMetrics共用)。
 * 各筆依所屬之月(依timeZone)分組，由舊到新逐月以mergeMonth併入；寫檔失敗(含寫入前重讀時讀不到既有之月檔)即印'can not save file <name>/<type>/<資料夾名>/<檔名> (<錯誤類別與代碼>)'並不再寫其後之月(免得留下中間缺月)。
 * 比合格之最新月檔新而不合格之月檔(scanMonths之invalidNewer)：本次取完(fetchComplete)且全部寫成、取得至少一筆(交易所確有回答)、該月無任何筆且整月在請求起點之後者，於刪除前重讀仍不合格(同時進行之另一次呼叫可能已寫入合格之內容)才刪除；重讀時讀不到者不刪除；刪除失敗或讀不到者印'can not remove file <name>/<type>/<資料夾名>/<檔名> (<錯誤類別與代碼>)'。
 *
 * @function saveMonthRows
 * @param {String} fd - 月檔之資料夾
 * @param {Array} rows - 新取得之各筆(依時刻不遞減)
 * @param {String} timeZone - 時區
 * @param {Object} store - 月檔之格式(見本檔開頭之說明)
 * @param {Object} sc - scanMonths之回傳 { cursor, invalidNewer }
 * @param {Number} startMs - 本次請求之起點毫秒(含)
 * @param {Boolean} fetchComplete - 本次是否取完
 * @returns {Object} 回傳 { segments, added, lastMs, saveError, saveErrorMs }，segments為本次寫入之月檔 [{ tag, n, added }]，lastMs為已存之末筆之時刻(無則null)，saveError為是否寫檔失敗，saveErrorMs為寫檔失敗之月之首筆時刻(未失敗為null)
 */
let saveMonthRows = (fd, rows, timeZone, store, sc, startMs, fetchComplete) => {

    //byTag, 各筆依所屬之月分組(遞增)
    let byTag = new Map()
    for (let v of rows) {
        let tag = monthTagOf(store.msOfNew(v), timeZone)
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
    let saveErrorMs = null
    for (let tag of [...byTag.keys()].sort()) {
        let vs = byTag.get(tag)
        let r = null
        try {
            r = mergeMonth(fd, tag, vs, timeZone, store)
        }
        catch (err) {
            console.log(`can not save file ${nameOf(fd, `${tag}.csv`)} ${getDiagBriefErr(err, { format: 'text', nested: ['cause'] })}`)
            saveError = true
            saveErrorMs = store.msOfNew(vs[0])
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

    //cleanup, 比合格之最新月檔新而不合格、本次無任何筆之月檔: 本次取完且全部寫成、取得至少一筆(交易所確有回答)、且整月在請求起點之後(本次已涵蓋該月)者刪除
    if (fetchComplete && !saveError && rows.length > 0) {
        for (let tag of sc.invalidNewer) {
            if (byTag.has(tag) || monthBounds(tag, timeZone).startMs < startMs) {
                continue
            }
            let fp = path.join(fd, `${tag}.csv`)
            try {
                if (parseMonthFile(fp, tag, timeZone, store) === null) { //同時進行之另一次呼叫可能已寫入合格之內容
                    chkFsResult(fsDeleteFileSafe(fp), 'failed to remove the month file') //占用類錯誤有界重試; 失敗拋固定訊息, 於下方印出
                }
            }
            catch (err) {
                console.log(`can not remove file ${nameOf(fd, `${tag}.csv`)} ${getDiagBriefErr(err, { format: 'text', nested: ['cause'] })}`)
            }
        }
    }

    return { segments, added, lastMs, saveError, saveErrorMs }
}


//readMonthRows, 讀取資料夾內之全部月檔(遞增)並轉為回傳之各筆; 任一月檔不合格即拋'invalid <label> file: <檔名>', 讀不到者拋固定訊息(見parseMonthFile、listMonthTags); 資料夾不存在時為空陣列
let readMonthRows = (fd, timeZone, store) => {
    let rs = []
    for (let tag of listMonthTags(fd)) {
        let p = parseMonthFile(path.join(fd, `${tag}.csv`), tag, timeZone, store)
        if (p === null) {
            throw new Error(`invalid ${store.label} file: ${tag}.csv`)
        }
        for (let v of p.rows) {
            rs.push(store.toRecord(v, timeZone))
        }
    }
    return rs
}


export { reMonthFile, monthTagOf, monthBounds, parseMonthFile, listMonthTags, scanMonths, writeAtomic, mergeMonth, saveMonthRows, readMonthRows }
