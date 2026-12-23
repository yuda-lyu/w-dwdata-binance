import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import map from 'lodash-es/map.js'
import istime from 'wsemi/src/istime.mjs'
import isday from 'wsemi/src/isday.mjs'
import addDay from 'wsemi/src/addDay.mjs'
import { requestRows } from './requestKlines.mjs'
import { paceRequest } from './downloadFunding.mjs'
import { checkEndpoint, checkTime, checkTimeMs, readTimeZone, readRunOpts } from './fundingCommon.mjs'
import { checkPathName } from './checkPaths.mjs'
import { getNetReader } from './opts.mjs'
import { readZipSingle } from './readZip.mjs'


ot.extend(utc)
ot.extend(timezone)


//幣安USDⓈ-M合約之metrics歷史(公開資料檔 data.binance.vision 之日檔)之下載與解析; 各日檔為一個zip, 內含一個CSV(每5分鐘一列, create_time為UTC)


let DAY = 24 * 60 * 60 * 1000

//METRICS_COLS, 日檔CSV之數值欄(交易所之欄名), 依序對應METRICS_KEYS(回傳之鍵名, 欄名之小駝峰)
let METRICS_COLS = ['sum_open_interest', 'sum_open_interest_value', 'count_toptrader_long_short_ratio', 'sum_toptrader_long_short_ratio', 'count_long_short_ratio', 'sum_taker_long_short_vol_ratio']
let METRICS_KEYS = ['sumOpenInterest', 'sumOpenInterestValue', 'countToptraderLongShortRatio', 'sumToptraderLongShortRatio', 'countLongShortRatio', 'sumTakerLongShortVolRatio']

//reNum, 數值欄之字面: 十進位, 可帶指數(交易所以Java之BigDecimal輸出, 0以'0E-8'表示; 2020~2026年之檔實見); 空值另計
let reNum = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/

//reCreateTime, create_time之字面(UTC)
let reCreateTime = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

//LIMIT_CSV_BYTES, 日檔解壓後之上限(每5分鐘一列之一日288列約3萬~6萬位元組, BTCUSDT 2020-09~2021-05之檔每列重複兩次), 超過者視為不合格(不解壓至記憶體)
let LIMIT_CSV_BYTES = 8 * 1024 * 1024

//METRICS_OPTS, metrics特有之請求選項: [名稱, 預設, iseint之範圍]; timeRequestGap: 相鄰兩次請求(前一次結束至下一次送出)至少相隔之毫秒數(公開資料檔為CDN之靜態檔, 未見官方限額; 預設同K線於2xx後之等待100毫秒)
let METRICS_OPTS = [
    ['timeRequestGap', 100, { use: 'timer' }],
]

//metricsPace, metrics請求之頻率節制狀態(行程內共用; 與資金費率之fundingPace分開, 佇列之鍵亦不同); 為可替換之物件屬性, 供測試重置
let metricsPace = {
    last: null,
}

//isValue, 數值欄之值是否合格: 空字串(交易所以""表示)或可帶指數之十進位且為有限數
let isValue = (s) => s === '' || (reNum.test(s) && Number.isFinite(Number(s)))

//unquote, CSV之一欄: 前後皆為雙引號者去除之(內部不得再有雙引號), 未加引號者不得含雙引號; 不合格回傳null
let unquote = (s) => {
    if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
        s = s.slice(1, -1)
    }
    if (s.includes('"')) {
        return null
    }
    return s
}


/**
 * 解析一個日檔之CSV(內部使用)。
 * 合格之條件：表頭含create_time、symbol與METRICS_COLS各恰一次(順序不拘；其餘之欄略過)；各列之欄數同表頭、雙引號只可包住整欄；create_time為'YYYY-MM-DD HH:mm:ss'之存在時刻(UTC)且在該日[00:00, 次日00:00)內；symbol同請求之交易對；數值欄為空或可帶指數之十進位(有限數)。可有UTF-8之BOM、CRLF換行與檔尾換行；只有表頭者為0列。
 * 同一create_time之多列：各欄皆同者只留一列(BTCUSDT 2020-09~2021-05之檔多數每列重複兩次)；任一欄不同者不合格(無從判定何者為真)。各列依時刻遞增排列(交易所2024-03以後部分之檔未排序)。
 *
 * @function parseMetricsCsv
 * @param {String} text - CSV之文字
 * @param {String} symbol - 交易對
 * @param {String} day - 日檔之日期'YYYY-MM-DD'(UTC)
 * @returns {Object} 合格時回傳 { ok: true, rows }，rows為 [{ timeMs, values }](依timeMs遞增、不重複，values為METRICS_COLS各欄之原字串，空值為'')；不合格時回傳 { ok: false, reason }，reason為'header'、'row'、'time'、'symbol'、'value'或'conflict'
 */
let parseMetricsCsv = (text, symbol, day) => {
    if (text.charCodeAt(0) === 0xfeff) {
        text = text.slice(1)
    }
    let lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
    if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop()
    }
    if (lines.length === 0) {
        return { ok: false, reason: 'header' }
    }

    //表頭: 各欄之位置
    let head = lines[0].split(',').map(unquote)
    let idx = (k) => {
        let i = head.indexOf(k)
        return i >= 0 && head.indexOf(k, i + 1) < 0 ? i : -1
    }
    let iTime = idx('create_time')
    let iSym = idx('symbol')
    let iCols = METRICS_COLS.map(idx)
    if (iTime < 0 || iSym < 0 || iCols.some((i) => i < 0)) {
        return { ok: false, reason: 'header' }
    }

    let d0 = Date.parse(`${day}T00:00:00Z`)
    let byTime = new Map()
    for (let k = 1; k < lines.length; k++) {
        let cs = lines[k].split(',').map(unquote)
        if (cs.length !== head.length || cs.some((c) => c === null)) {
            return { ok: false, reason: 'row' }
        }
        let t = cs[iTime]
        let iso = t.replace(' ', 'T')
        let ms = reCreateTime.test(t) && istime(iso) ? Date.parse(`${iso}Z`) : NaN //istime只收存在之日期與時刻(Date.parse會把2024-02-30進位)
        if (!Number.isSafeInteger(ms) || ms < d0 || ms >= d0 + DAY) {
            return { ok: false, reason: 'time' }
        }
        if (cs[iSym] !== symbol) {
            return { ok: false, reason: 'symbol' }
        }
        let values = iCols.map((i) => cs[i])
        if (!values.every(isValue)) {
            return { ok: false, reason: 'value' }
        }
        let prev = byTime.get(ms)
        if (prev !== undefined) {
            if (prev.values.some((v, i) => v !== values[i])) {
                return { ok: false, reason: 'conflict' }
            }
            continue
        }
        byTime.set(ms, { timeMs: ms, values })
    }
    let rows = [...byTime.values()].sort((a, b) => a.timeMs - b.timeMs)
    return { ok: true, rows }
}


/**
 * 解析一個日檔(zip)(內部使用)：zip須只含一個檔且完整(見readZipSingle)，其內容以UTF-8解碼後依parseMetricsCsv解析。
 *
 * @function parseMetricsZip
 * @param {*} data - 回應之內容(Buffer)
 * @param {String} symbol - 交易對
 * @param {String} day - 日檔之日期'YYYY-MM-DD'(UTC)
 * @returns {Object} 同parseMetricsCsv；zip不合格時為 { ok: false, reason: 'zip' }
 */
let parseMetricsZip = (data, symbol, day) => {
    let z = readZipSingle(data, LIMIT_CSV_BYTES)
    if (z === null) {
        return { ok: false, reason: 'zip' }
    }
    return parseMetricsCsv(z.data.toString('utf8'), symbol, day)
}


/**
 * 日檔之網址(內部使用)：'<endpoint>/<symbol>/<symbol>-metrics-<day>.zip'，endpoint之路徑末尾之'/'可有可無，交易對以encodeURIComponent編碼；endpoint之查詢字串保留，'#'以後不用。
 *
 * @function metricsFileUrl
 * @param {String} endpoint - 日檔所在之資料夾網址，例如 'https://data.binance.vision/data/futures/um/daily/metrics'
 * @param {String} symbol - 交易對
 * @param {String} day - 'YYYY-MM-DD'(UTC)
 * @returns {String} 回傳網址
 */
let metricsFileUrl = (endpoint, symbol, day) => {
    let u = new URL(endpoint)
    let base = u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`
    let s = encodeURIComponent(symbol)
    u.pathname = `${base}${s}/${s}-metrics-${day}.zip`
    u.hash = ''
    return u.href
}


//utcDayOf, 時刻(毫秒)所在之UTC日'YYYY-MM-DD'; 非有限之時刻為''
let utcDayOf = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '')


/**
 * 取得[startMs, endMs]所涵蓋之各日檔(內部使用，供downloadMetrics與saveMetrics)。
 * 請求之日：自startMs所在之UTC日起，至endMs所在之UTC日與「現在之前一個UTC日」之較早者(當日尚未結束，交易所只於日後發布當日之檔；實測約於次日07:00~08:00 UTC)，逐日依序各一個請求(GET，不帶查詢參數)；各日之列只取時刻在[startMs, endMs]內者。
 * 每個請求(含重試)依fu.timeRequestGap節制(行程內排隊，與資金費率之佇列分開)；各日沿用requestRows之重試、逾時、分類與停止(418、429超過上限或用盡重試、403用盡重試)。
 * HTTP 404為該日無檔(交易所未提供、上市前或尚未發布)，列入missingDays而不算失敗、不重試；HTTP 2xx而zip或CSV不合格為'invalidResponse'而重試；其餘失敗之日即停止，已取得之各日(自起點起連續無缺，404之日除外)仍回傳。
 *
 * @async
 * @function fetchMetricsDays
 * @param {String} endpoint - 日檔所在之資料夾網址
 * @param {String} symbol - 交易對
 * @param {Number} startMs - 起點毫秒(含)
 * @param {Number} endMs - 終點毫秒(含)
 * @param {Object} fo - 重試與逾時 { retryTimes, timeRetry, timeRetryMax, timeRequest }
 * @param {Object} fu - { timeRequestGap }
 * @param {Object} [hooks={}] - { onInvalid(day, reason), log(day, msg) }：onInvalid於每次不合格之回應後呼叫；log於重試前呼叫(見requestRows)
 * @returns {Promise} resolve回傳 { rows, complete, days, files, missingDays, attempts, fail }，rows為各列 [{ timeMs, values }](依時刻遞增、不重複)，days為請求之日數(含失敗之日)，files為取得之日檔數，missingDays為無檔(404)之日['YYYY-MM-DD']，fail於未取完時為 { kind, httpStatus, code, attempts, day, startTime }(startTime為失敗之日於範圍內之起點毫秒)，否則為null
 */
let fetchMetricsDays = async (endpoint, symbol, startMs, endMs, fo, fu, hooks = {}) => {
    let ctx = {}
    //dayEnd, 請求之終日: endMs與「現在之前一日(24小時前)」之較早者所在之UTC日
    let dayEnd = utcDayOf(Math.min(endMs, Date.now() - DAY))
    let rows = []
    let days = 0
    let files = 0
    let missingDays = []
    let attempts = 0
    let fail = null
    //自startMs所在之UTC日起以addDay逐日至dayEnd(不預先展開整段); 起日晚於終日、起訖無效或超出0000~9999年即不請求, 9999-12-31之次日addDay回''而止
    for (let day = utcDayOf(startMs); isday(day) && day <= dayEnd; day = addDay(day, 1)) {
        let parsed = null
        let shape = {
            body: 'buffer',
            isData: (data) => {
                parsed = parseMetricsZip(data, symbol, day)
                return parsed.ok
            },
            afterOk: null,
            send: (request) => paceRequest(fu.timeRequestGap, request, metricsPace, 'metrics'),
        }
        let hk = {
            onAttempt: (response, c) => {
                if (c.kind === 'invalidResponse' && hooks.onInvalid) {
                    hooks.onInvalid(day, parsed.reason)
                }
            },
            log: hooks.log ? (msg) => hooks.log(day, msg) : null,
        }
        let d = await requestRows(metricsFileUrl(endpoint, symbol, day), {}, fo, ctx, hk, shape)
        days++
        attempts += d.attempts
        if (d.kind === 'ok') {
            files++
            for (let r of parsed.rows) {
                if (r.timeMs >= startMs && r.timeMs <= endMs) {
                    rows.push(r)
                }
            }
            continue
        }
        if (d.kind === 'httpError' && d.httpStatus === 404) {
            missingDays.push(day)
            continue
        }
        fail = { kind: d.kind, httpStatus: d.httpStatus, code: d.code, attempts: d.attempts, day, startTime: Math.max(startMs, Date.parse(`${day}T00:00:00Z`)) }
        break
    }
    return { rows, complete: fail === null, days, files, missingDays, attempts, fail }
}


//logMetricsFail, 未取完時之訊息(不含網址)
let logMetricsFail = (symbol, fail) => {
    console.log(`can not get metrics-data for symbol[${symbol}]`, `kind[${fail.kind}] status[${fail.httpStatus}] code[${fail.code}] attempts[${fail.attempts}] day[${fail.day}]`)
}

//getMetricsHooks, 各次請求之訊息(不含網址): 不合格之日檔每次嘗試各印一行; useShowLog時印重試
let getMetricsHooks = (symbol, useShowLog) => {
    return {
        onInvalid: (day, reason) => {
            console.log(`invalid metrics file for symbol[${symbol}] day[${day}] reason[${reason}]`)
        },
        log: useShowLog
            ? (day, msg) => {
                console.log(`get metrics-data for symbol[${symbol}] day[${day}] ${msg}`)
            }
            : null,
    }
}

//logNoFile, 請求之日皆無檔(404)時之訊息: 交易對、端點有誤或尚未發布, 免得0筆被當成正常
let logNoFile = (symbol, d) => {
    console.log(`no metrics file for symbol[${symbol}] days[${d.days}] from[${d.missingDays[0]}] to[${d.missingDays[d.missingDays.length - 1]}]`)
}


/**
 * 日檔之一列轉為回傳之一筆(內部使用)：{ time, timeMs, ...METRICS_KEYS }。
 *
 * @function toMetricsRecord
 * @param {Object} r - 一列 { timeMs, values }
 * @param {String} timeZone - 時間字串之時區
 * @param {String} [time] - 已知之時間字串(未給則依timeZone換算)
 * @returns {Object} 回傳物件，time為依timeZone之'YYYY-MM-DDTHH:mm:ss'，timeMs為create_time之毫秒，各數值欄為數值(空值為null)
 */
let toMetricsRecord = (r, timeZone, time) => {
    let o = {
        time: time !== undefined ? time : ot.tz(r.timeMs, timeZone).format('YYYY-MM-DDTHH:mm:ss'),
        timeMs: r.timeMs,
    }
    for (let i = 0; i < METRICS_KEYS.length; i++) {
        o[METRICS_KEYS[i]] = r.values[i] === '' ? null : Number(r.values[i])
    }
    return o
}


/**
 * 下載指定時間區間內之幣安USDⓈ-M合約之metrics歷史(公開資料檔，例如'https://data.binance.vision/data/futures/um/daily/metrics')，回傳各筆。
 * 資料為每5分鐘一筆之快照(create_time為UTC之快照時刻)：持倉量(sum_open_interest)、持倉價值(sum_open_interest_value)、大戶帳戶多空比(count_toptrader_long_short_ratio)、大戶持倉多空比(sum_toptrader_long_short_ratio)、全體帳戶多空比(count_long_short_ratio)、主動買賣量比(sum_taker_long_short_vol_ratio)。交易所每UTC日一個zip，故逐日各一個請求(見fetchMetricsDays)；尚未結束之UTC日不請求；某日無檔(HTTP 404)者略過而不算失敗。
 * 時間字串依opt.timeZone解析：timeStart為起點(含)，timeEnd含該秒(至.999毫秒)。
 * 重試、逾時、回應之分類與停止同downloadFunding(預設重試3次，間隔1、3、9秒；418不重試；429之Retry-After超過opt.timeRetryMax或用盡重試、403用盡重試即不再送出後續之日)；HTTP 2xx而zip或CSV不合格者重試，每次嘗試各印一行'invalid metrics file for symbol[...] day[...] reason[...]'。請求之日皆無檔時印一行'no metrics file for symbol[...] ...'。
 *
 * @async
 * @function downloadMetrics
 * @param {String} endpoint - 日檔所在之資料夾網址(http或https)，例如 'https://data.binance.vision/data/futures/um/daily/metrics'
 * @param {String} symbol - 交易對，例如 'BTCUSDT'(大小寫須同交易所；組成網址之一段，規則同name)
 * @param {String} timeStart - 開始時間，格式為 'YYYY-MM-DDTHH:mm:ss'(依opt.timeZone，須為存在之日期與時刻，不早於1970-01-01T00:00:00Z)
 * @param {String} timeEnd - 結束時間，格式同timeStart(含該秒)，不得早於timeStart
 * @param {Object} [opt={}] - 可選參數設定(一般物件；undefined與null視為未給)
 * @param {*} [opt.proxy] - 已移除：給了(undefined與null以外之任何值)即拒絕，見downloadData
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時間字串之時區；決定資料口徑，給了而無效即拒絕
 * @param {Integer} [opt.timeRequestGap=100] - 相鄰兩次請求至少相隔之毫秒數(非負整數，上限2147483647；0為不節制)
 * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數(非負整數)，0代表不重試
 * @param {Integer} [opt.timeRetry=1000] - 第i次重試前等待timeRetry*3^(i-1)毫秒，每次等待不超過timeRetryMax
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限毫秒數
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時毫秒數
 * @param {Boolean} [opt.useShowLog=false] - 是否顯示進度與重試之log
 * @param {Boolean} [opt.debug=false] - 執行參數因無效而改用預設時是否輸出警告
 * @param {Function} [opt.funLog] - 警告之出口(未給用console.warn)
 * timeRequestGap、retryTimes、timeRetry、timeRetryMax、timeRequest、useShowLog為執行參數：undefined與null視為未給(用預設)，給了而無效改用預設，不拋錯；整數類接受數字字串並轉為數值。
 * @returns {Promise} 回傳Promise，resolve回傳各筆之陣列(依時刻遞增；區間內無資料時為空陣列)，各筆為 { time, timeMs, sumOpenInterest, sumOpenInterestValue, countToptraderLongShortRatio, sumToptraderLongShortRatio, countLongShortRatio, sumTakerLongShortVolRatio }(見toMetricsRecord)；任一日重試後仍失敗時為undefined(不回傳不完整之結果)；endpoint、symbol、timeStart、timeEnd、opt、opt.timeZone無效時於任何連網前reject，訊息依'invalid <名稱>: must <規則>'且不帶輸入值
 * @example
 *
 * import WDwdataBinance from './src/WDwdataBinance.mjs'
 *
 * let wdd = WDwdataBinance()
 * let rs = await wdd.downloadMetrics('https://data.binance.vision/data/futures/um/daily/metrics', 'BTCUSDT', '2024-01-01T00:00:00', '2024-01-01T23:59:59', { timeZone: 'UTC' })
 * console.log(rs.length, rs[0])
 * // => 288 { time: '2024-01-01T00:00:00', timeMs: 1704067200000, sumOpenInterest: 74006.266, sumOpenInterestValue: 3131493738.8974, countToptraderLongShortRatio: 1.3682031, sumToptraderLongShortRatio: 1.253668, countLongShortRatio: 1.50710938, sumTakerLongShortVolRatio: 1.31174499 }
 *
 */
let downloadMetrics = async (endpoint, symbol, timeStart, timeEnd, opt = {}) => {
    let d = await downloadMetricsDetail(endpoint, symbol, timeStart, timeEnd, opt)
    return d.result
}


/**
 * 同downloadMetrics，另回傳各日之結果(內部使用)。
 *
 * @async
 * @function downloadMetricsDetail
 * @param {String} endpoint - 同downloadMetrics
 * @param {String} symbol - 同downloadMetrics
 * @param {String} timeStart - 同downloadMetrics
 * @param {String} timeEnd - 同downloadMetrics
 * @param {Object} [opt={}] - 同downloadMetrics
 * @returns {Promise} resolve回傳 { result, complete, days, files, missingDays, attempts, fail }，result同downloadMetrics之回傳，其餘見fetchMetricsDays
 */
let downloadMetricsDetail = async (endpoint, symbol, timeStart, timeEnd, opt = {}) => {

    //check
    checkEndpoint(endpoint)
    checkPathName(symbol, 'symbol')
    checkTime(timeStart, 'timeStart')
    checkTime(timeEnd, 'timeEnd')
    let rd = getNetReader('downloadMetrics', opt)

    //timeZone, 給了而無效即拋(先於任何連網)
    let timeZone = readTimeZone(rd)

    //startMs, endMs, 換算判定(早於1970-01-01T00:00:00Z即拒, 先於任何連網); timeEnd含該秒
    let startMs = ot.tz(timeStart, timeZone).valueOf()
    checkTimeMs(startMs, 'timeStart')
    let endMs = ot.tz(timeEnd, timeZone).valueOf()
    checkTimeMs(endMs, 'timeEnd')
    endMs += 999
    if (endMs < startMs) {
        throw new Error('invalid timeEnd: must not be earlier than timeStart')
    }

    //執行參數(給了而無效改用預設)
    let { fo, fu, useShowLog } = readRunOpts('downloadMetrics', rd, METRICS_OPTS)

    let d = await fetchMetricsDays(endpoint, symbol, startMs, endMs, fo, fu, getMetricsHooks(symbol, useShowLog))
    if (!d.complete) {
        logMetricsFail(symbol, d.fail)
    }
    else if (d.days > 0 && d.files === 0) {
        logNoFile(symbol, d)
    }
    if (useShowLog) {
        console.log(`get metrics-data for symbol[${symbol}] days[${d.days}] files[${d.files}] missing[${d.missingDays.length}] n[${d.rows.length}]${d.complete ? '' : ' incomplete'}`)
    }

    return {
        result: d.complete ? map(d.rows, (r) => toMetricsRecord(r, timeZone)) : undefined,
        complete: d.complete,
        days: d.days,
        files: d.files,
        missingDays: d.missingDays,
        attempts: d.attempts,
        fail: d.fail,
    }
}


export { METRICS_COLS, METRICS_KEYS, METRICS_OPTS, LIMIT_CSV_BYTES, reNum, metricsPace, isValue, parseMetricsCsv, parseMetricsZip, metricsFileUrl, fetchMetricsDays, logMetricsFail, getMetricsHooks, logNoFile, toMetricsRecord, downloadMetricsDetail }
export default downloadMetrics
