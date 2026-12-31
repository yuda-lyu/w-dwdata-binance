import path from 'path'
import size from 'lodash-es/size.js'
import { METRICS_COLS, METRICS_OPTS, isValue, fetchMetricsDays, getMetricsHooks, logMetricsFail, logNoFile, toMetricsRecord } from './downloadMetrics.mjs'
import { parseMonthFile, scanMonths, saveMonthRows, readMonthRows } from './monthStore.mjs'
import { checkEndpoint, readTimeZone, readDayStart, readRunOpts } from './fundingCommon.mjs'
import { getReader, getNetReader } from './opts.mjs'
import { ensureFolder } from './folders.mjs'
import { checkPathRoot, checkPathName, readFdData } from './checkPaths.mjs'
import { ms2time, time2ms } from './timeZone.mjs'


//METRICS_FOLDER, metrics之資料夾名(位於<fdData>/<name>/<type>/之下): 不是週期鍵、亦非合併之資料夾名, 故與K線、資金費率之資料夾不共用, 即使type相同
let METRICS_FOLDER = 'metrics'

//月檔之檔名、分月、列舉、續抓之掃描、併入與原子寫入見monthStore.mjs(與資金費率共用之單一實作); 本檔只定metrics之月檔格式與識別鍵(METRICS_STORE)


/**
 * 日檔之一列轉為月檔之一列(內部使用)：'時間字串, 毫秒, 6個數值欄'(以', '分隔，同K線分段檔與資金費率月檔)；數值欄為交易所之原字串(不經浮點；空值為空欄)。
 *
 * @function formatMetricsLine
 * @param {Object} r - 一列 { timeMs, values }
 * @param {String} timeZone - 時間字串之時區
 * @returns {String} 回傳一列
 */
let formatMetricsLine = (r, timeZone) => {
    return [ms2time(r.timeMs, timeZone), r.timeMs, ...r.values].join(', ')
}


//METRICS_STORE, metrics之月檔格式(見monthStore.mjs): 每列8欄'時間字串, 毫秒, METRICS_COLS之6欄', 月檔上限8MiB(每5分鐘一列之一個月8928列, 每列約120~180位元組, 約1~1.6MB);
//識別鍵為時刻(create_time; 日檔內同一時刻只留一列), 故同一月檔內之毫秒嚴格遞增
let METRICS_STORE = {
    label: 'metrics',
    cols: 2 + METRICS_COLS.length,
    limitBytes: 8 * 1024 * 1024,
    parseRow: (cs, timeMs) => {
        let [time, , ...values] = cs
        if (!values.every(isValue)) {
            return null
        }
        return { time, timeMs, values }
    },
    keyOf: (row) => row.timeMs,
    keyOfNew: (r) => r.timeMs,
    msOfNew: (r) => r.timeMs,
    formatLine: formatMetricsLine,
    toRecord: (v, timeZone) => toMetricsRecord(v, timeZone, v.time),
}


/**
 * 讀取並檢查一個月檔(內部使用)。合格之條件：檔名為該月1日00:00之tag、不超過8MiB、至少一列；每列8欄(時間字串、毫秒、METRICS_COLS之6欄；可為CRLF換行，可有檔尾換行)，毫秒為整數、各數值欄為空或可帶指數之十進位(有限數)；毫秒嚴格遞增且皆在該月(依timeZone)之內；首末兩列之時間字串與其毫秒依timeZone相符(變更timeZone者不合格)。檢查之流程為monthStore.mjs之parseMonthFile(與資金費率共用)。
 *
 * @function parseMetricsFile
 * @param {String} fp - 月檔路徑
 * @param {String} tag - 月之tag(檔名去副檔名)
 * @param {String} timeZone - 時區
 * @returns {Object|null} 合格時回傳 { tag, lines, rows }，lines為各列(去CR)，rows為各列之 { time, timeMs, values }；不合格或不存在時回傳null；讀不到(權限、占用等)時拋固定訊息(見parseMonthFile)
 */
let parseMetricsFile = (fp, tag, timeZone) => parseMonthFile(fp, tag, timeZone, METRICS_STORE)


/**
 * 下載並儲存幣安USDⓈ-M合約之metrics歷史(公開資料檔之日檔)，可自上次已存之末筆續抓(重跑不重複、不遺漏已取得之日)。
 * 存於'<fdData>/<name>/<type>/metrics/'資料夾，每月(依opt.timeZone之該月1日00:00起)一個檔'YYYYMM01000000.csv'，每列為'時間字串, 毫秒, sum_open_interest, sum_open_interest_value, count_toptrader_long_short_ratio, sum_toptrader_long_short_ratio, count_long_short_ratio, sum_taker_long_short_vol_ratio'(數值為交易所之原字串，空值為空欄)。資料夾名'metrics'不是週期鍵，故與K線、資金費率之資料夾不共用(即使type相同)。
 * 續抓：由新到舊找第一個合格之月檔(見parseMetricsFile)，自其末列之時刻(含；所在之UTC日之檔重新請求)至現在(無合格之月檔時自opt.dayStart之00:00起)，逐UTC日請求(見fetchMetricsDays；尚未結束之日不請求)；取得之各列依所屬之月併入，寫入前重讀該月檔、只加既有者所無之時刻，以寫暫存檔再改名之方式覆寫；無新列之月不寫(不改修改時間)。資料夾於送出請求前即建立，故全部之日皆無檔時亦存在(內無月檔)。
 * 完整性：請求之各日皆取得合格之日檔或無檔(HTTP 404)即為取完(complete為true)；無檔之日列於missingDays(不算失敗；其後之日取得時，續抓之起點越過該日，該日不再請求)。某日失敗時，其前之各日照存、complete為false並列於failed，下次自新的末筆續抓；寫檔失敗時不再寫其後之月(免得留下中間缺月)。
 * 不合格之月檔：比合格之最新月檔新者視為不存在(自合格者之末列重抓，有新列即覆寫)；本次取完、取得至少一列且該月整月在請求之起點之後而無任何列者，刪除該檔。較舊者不檢查(readMetrics讀取時檢查並拋錯)。手動重置：刪除資料夾(下次自dayStart重抓)，或刪除自某月起之全部月檔(下次自剩餘之末列續抓)；只刪中間之月檔不會被補回。
 * 讀不到既有之月檔(權限、占用、開檔數過多等)之處置同saveFunding：找續抓之起點時於任何連網前以固定訊息拒絕，寫入前重讀時同寫檔失敗，刪除前重讀時不刪除；既有之月檔皆不動。
 * 月檔之續抓、併入、原子寫入與刪除為monthStore.mjs之單一實作(與saveFunding共用)。
 * 不使用K線之缺根紀錄('_gaps.json')：日檔之無檔不標註、不寫紀錄檔。
 *
 * @async
 * @function saveMetrics
 * @param {String} name - 資料名稱分類，例如幣種代號(如 BTC)；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} type - 資料類型分類，例如 'metrics'；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} endpoint - 完整之 http:// 或 https:// 網址(不含空白與控制字元，不代為去除)：日檔所在之資料夾，例如 'https://data.binance.vision/data/futures/um/daily/metrics'
 * @param {String} symbol - 交易對，例如 'BTCUSDT'(組成網址之一段，規則同name)
 * @param {Object} [opt={}] - 可選設定參數(一般物件；undefined與null視為未給)
 * @param {*} [opt.proxy] - 已移除：給了(undefined與null以外之任何值)即拒絕，見downloadData
 * @param {String} [opt.dayStart='2020-01-01'] - 首次抓取之起始日(依timeZone之00:00，不早於1970-01-01T00:00:00Z)；已有合格之月檔者自其末列續抓。決定資料口徑，給了而無效即拒絕
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時間字串與月檔之分月所用之時區；決定資料口徑，給了而無效即拒絕
 * @param {String} [opt.fdData='./data'] - 儲存的根資料夾路徑(拒絕條件見saveData之〈根資料夾〉)；決定寫入目標，undefined與null視為未給(用預設)；指向一般檔案或資料夾建不起來時，於任何連網前以固定訊息'failed to create the data folder'拒絕(不帶路徑，系統錯誤碼設於err.code)
 * @param {Integer} [opt.timeRequestGap=100] - 相鄰兩次請求至少相隔之毫秒數(見downloadMetrics)
 * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數
 * @param {Integer} [opt.timeRetry=1000] - 重試之間隔基數(毫秒)
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限(毫秒)
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時(毫秒)
 * @param {Boolean} [opt.useShowLog=false] - 是否顯示log
 * @param {Boolean} [opt.debug=false] - 執行參數因無效而改用預設時是否輸出警告
 * @param {Function} [opt.funLog] - 警告之出口(未給用console.warn)
 * timeRequestGap、retryTimes、timeRetry、timeRetryMax、timeRequest、useShowLog為執行參數，給了而無效改用預設(不拋)。
 * @returns {Promise} resolve回傳物件 { fd, timeFrom, timeLast, added, segments, complete }，fd為資料夾之絕對路徑，timeFrom為本次請求之起點(時間字串，含)，timeLast為已存之末列之時間字串(無則undefined)，added為本次新增之列數，segments為本次寫入之月檔 [{ tag, n, added }](n為該檔之總列數)，complete為本次是否取完且全部寫成；有無檔之日時另含missingDays ['YYYY-MM-DD'](UTC日)；未取完時另含failed [{ ts, te, kind, httpStatus, code, attempts, day }](kind為requestRows之分類或'saveError'；day為失敗之UTC日，寫檔失敗為null)；name、type、endpoint、symbol、opt、dayStart、timeZone、fdData無效時於任何連網、建夾、寫檔前reject
 */
let saveMetrics = async (name, type, endpoint, symbol, opt = {}) => {

    //check
    checkPathName(name, 'name')
    checkPathName(type, 'type')
    checkEndpoint(endpoint)
    checkPathName(symbol, 'symbol')
    let rd = getNetReader('saveMetrics', opt)

    //決定資料口徑與寫入目標之選項, 給了而無效即拋(先於任何連網、建夾、寫檔)
    let dayStart = readDayStart(rd)
    let timeZone = readTimeZone(rd, dayStart)
    let fdData = readFdData(rd)

    //執行參數(給了而無效改用預設)
    let { fo, fu, useShowLog } = readRunOpts('saveMetrics', rd, METRICS_OPTS)

    //fd
    let fd = path.resolve(fdData, name, type, METRICS_FOLDER)
    ensureFolder(fd) //先於任何連網建立(資料夾可為目錄連結), 建不起來即拋(固定訊息), 免得下載後才發現無處可存

    //sc, 續抓之起點: 合格之最新月檔之末列時刻(含), 無則dayStart之00:00
    let sc = scanMonths(fd, timeZone, METRICS_STORE)
    let startMs = sc.cursor ? sc.cursor.timeMs : time2ms(`${dayStart}T00:00:00`, timeZone)
    let endMs = Date.now()
    let timeFrom = ms2time(startMs, timeZone)

    if (useShowLog) {
        console.log(`get ${name} ${type} metrics [${timeFrom}] -> [now] downloading...`)
    }

    //d, 逐日取得
    let d = await fetchMetricsDays(endpoint, symbol, startMs, endMs, fo, fu, getMetricsHooks(symbol, useShowLog))
    let failed = []
    if (!d.complete) {
        logMetricsFail(symbol, d.fail)
        failed.push({ ts: ms2time(d.fail.startTime, timeZone), te: ms2time(endMs, timeZone), kind: d.fail.kind, httpStatus: d.fail.httpStatus, code: d.fail.code, attempts: d.fail.attempts, day: d.fail.day })
    }
    else if (d.days > 0 && d.files === 0) {
        logNoFile(symbol, d)
    }

    //w, 依月併入(寫檔失敗即不再寫其後之月)並刪除已確定無資料之不合格月檔(見monthStore.mjs之saveMonthRows)
    let w = saveMonthRows(fd, d.rows, timeZone, METRICS_STORE, sc, startMs, d.complete)
    if (w.saveError) {
        failed.push({ ts: ms2time(w.saveErrorMs, timeZone), te: ms2time(endMs, timeZone), kind: 'saveError', httpStatus: null, code: null, attempts: 0, day: null })
    }

    let complete = d.complete && !w.saveError
    if (useShowLog) {
        console.log(`get ${name} ${type} metrics [${timeFrom}] -> [now] ${complete ? 'finish' : 'incomplete'} added[${w.added}] missing[${d.missingDays.length}]`)
    }

    let r = {
        fd,
        timeFrom,
        timeLast: w.lastMs === null ? undefined : ms2time(w.lastMs, timeZone),
        added: w.added,
        segments: w.segments,
        complete,
    }
    if (size(d.missingDays) > 0) {
        r.missingDays = d.missingDays
    }
    if (size(failed) > 0) {
        r.failed = failed
    }
    return r
}


/**
 * 讀取已存之metrics(saveMetrics之資料夾'<fdData>/<name>/<type>/metrics/'之各月檔)，不連網、不寫檔。
 * 逐檔檢查(見parseMetricsFile；各列須在其月之內，故跨檔亦遞增)；任一月檔不合格即拋錯(訊息含檔名；處置：刪除該檔及其後之全部月檔，再以saveMetrics續抓)；讀不到資料夾或月檔(權限、占用等)即拋固定訊息(同saveMetrics；檔案不必刪除，恢復可讀後再讀)。
 * 一次讀入全部月檔(2020-09起約66萬筆；不提供期間篩選，要部分期間者讀入後自行篩選)。
 *
 * @function readMetrics
 * @param {String} fdData - 儲存的根資料夾路徑(拒絕條件見saveData之〈根資料夾〉)，同saveMetrics之opt.fdData
 * @param {String} name - 資料名稱分類；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} type - 資料類型分類；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {Object} [opt={}] - 可選設定參數(一般物件；undefined與null視為未給)
 * @param {String} [opt.timeZone='Asia/Taipei'] - 存檔時所用之時區(同saveMetrics)；給了而無效即拋
 * @returns {Array} 回傳各筆之陣列(依時刻遞增)，各筆同downloadMetrics；資料夾不存在時為空陣列；fdData、name、type、opt、timeZone無效時拋錯
 * @example
 *
 * import { readMetrics } from './src/saveMetrics.mjs'
 *
 * let rs = readMetrics('./data', 'BTC', 'metrics', { timeZone: 'UTC' })
 * // => [{ time: '2024-01-01T00:00:00', timeMs: 1704067200000, sumOpenInterest: 74006.266, ... }, ...]
 *
 */
let readMetrics = (fdData, name, type, opt = {}) => {
    checkPathRoot(fdData, 'fdData')
    checkPathName(name, 'name')
    checkPathName(type, 'type')
    let rd = getReader('readMetrics', opt)
    let timeZone = readTimeZone(rd)
    let fd = path.resolve(fdData, name, type, METRICS_FOLDER)
    return readMonthRows(fd, timeZone, METRICS_STORE)
}


export { METRICS_FOLDER, METRICS_STORE, formatMetricsLine, parseMetricsFile, readMetrics }
export default saveMetrics
