import get from 'lodash-es/get.js'
import trim from 'lodash-es/trim.js'
import isarr from 'wsemi/src/isarr.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import delay from 'wsemi/src/delay.mjs'
import timers from './timers.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import parseRetryAfter from './retryAfter.mjs'
import isKlineNum from './klineNum.mjs'


//FETCH_OPTS, 請求之選項: [名稱, 預設, iseint之範圍, 種類描述(opt.debug警告用)]; 計時毫秒用'timer'(上限2147483647, 超過時setTimeout會改以1毫秒觸發), 次數用'count'
let FETCH_OPTS = [
    ['retryTimes', 3, { use: 'count' }, 'an integer from 0 to 4294967295'],
    ['timeRetry', 1000, { use: 'timer' }, 'an integer from 0 to 2147483647'],
    ['timeRetryMax', 60 * 1000, { use: 'timer' }, 'an integer from 0 to 2147483647'],
    ['timeRequest', 30 * 1000, { use: 'timer', min: 1 }, 'an integer from 1 to 2147483647'],
    ['netFailTimes', 3, { use: 'count' }, 'an integer from 0 to 4294967295'],
]


/**
 * 以讀取函數取得請求之選項(內部使用；saveData、syncData、downloadData於入口取得rd後共用)：皆為執行參數(不決定刪除量、資源歸屬、寫入目標與資料口徑)，undefined與null視為未給，給了而無效者改用預設，不拋錯(輸入檢測規格K3)；整數類以wsemi之rd.int讀取(iseint判定，接受數字字串並轉為數值，K7)，其後一律使用轉換值(K4)。
 *
 * @function readFetchOpts
 * @param {Function} rd - 呼叫端於入口以getReader(或getNetReader)取得之讀取函數
 * @returns {Object} 回傳物件 { retryTimes, timeRetry, timeRetryMax, timeRequest, netFailTimes }
 */
let readFetchOpts = (rd) => {
    let r = {}
    for (let [k, def, spec, desc] of FETCH_OPTS) {
        r[k] = rd.int(k, def, spec, desc)
    }
    return r
}


/**
 * 取得請求之選項(重試次數、重試間隔、等待上限、逾時、連續連線層失敗之停止段數)。皆為執行參數：undefined與null視為未給，給了而無效(非整數、Infinity、'0x10'、負數、超出範圍等)者改用預設，不拋錯(輸入檢測規格K3)；整數類接受數字字串並轉為數值(K7，如'3'即3)，其後一律使用轉換值(K4)。
 *
 * @function getFetchOpts
 * @param {Object} [opt={}] - 設定參數
 * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數(非負整數)，0代表不重試
 * @param {Integer} [opt.timeRetry=1000] - 第i次重試前等待timeRetry*3^(i-1)毫秒(預設1、3、9秒；非負整數，上限2147483647)，每次等待不超過timeRetryMax
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限毫秒數(非負整數，上限2147483647)；交易所以429回應而Retry-After超過此值時，本次執行停止送出後續請求
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時毫秒數(正整數，上限2147483647，自送出至收完回應)
 * @param {Integer} [opt.netFailTimes=3] - saveData於連續此數之分段皆為連線層失敗(連線錯誤、逾時)時，停止本次執行之後續請求(非負整數)，0代表不停止
 * @returns {Object} 回傳物件 { retryTimes, timeRetry, timeRetryMax, timeRequest, netFailTimes }
 */
let getFetchOpts = (opt = {}) => {
    return readFetchOpts(getOptReader('w-dwdata-binance getFetchOpts', opt))
}


//ERR_CODES, 內建fetch(undici)之錯誤代碼對應至訊息與回傳所用之代碼: 未收到回應即中斷、各類逾時(內建fetch另有連線10秒、回應標頭與本體各300秒之上限)
let ERR_CODES = {
    UND_ERR_SOCKET: 'ECONNRESET',
    UND_ERR_CONNECT_TIMEOUT: 'ETIMEDOUT',
    UND_ERR_HEADERS_TIMEOUT: 'ETIMEDOUT',
    UND_ERR_BODY_TIMEOUT: 'ETIMEDOUT',
}


//decodeSafe, 百分比解碼, 解不出者原樣
let decodeSafe = (v) => {
    try {
        return decodeURIComponent(v)
    }
    catch (err) {
        return v
    }
}


//buildRequest, 端點與查詢參數組成請求之網址與標頭: 端點之#以後不送出, 既有之查詢字串保留並以'&'接上參數(以URLSearchParams組; 參數為空物件時不接任何字元, 供以網址指定檔案之請求);
//端點含帳密者改以Authorization(Basic)標頭送出(內建fetch不接受網址內帳密); 只支援http與https; 明給Accept: application/json, 其餘標頭為內建fetch之預設
let buildRequest = (endpoint, params) => {
    let u = new URL(endpoint) //無法解析者拋TypeError, code為'ERR_INVALID_URL'
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        throw Object.assign(new TypeError('unsupported protocol'), { code: 'ERR_BAD_REQUEST' })
    }
    let headers = { Accept: 'application/json' }
    if (u.username !== '' || u.password !== '') {
        headers.Authorization = `Basic ${Buffer.from(`${decodeSafe(u.username)}:${decodeSafe(u.password)}`).toString('base64')}`
        u.username = ''
        u.password = ''
    }
    let search = u.search
    u.search = ''
    u.hash = ''
    let q = String(new URLSearchParams(params))
    if (q === '') {
        return { url: `${u.href}${search}`, headers }
    }
    return { url: `${u.href}${search ? `${search}&` : '?'}${q}`, headers }
}


//parseBody, 回應本體(內建fetch之text()以UTF-8解碼並去除BOM): 可解析為JSON者回傳解析值, 否則(含空字串)回傳原字串, 是否合格由classifyResult依形狀判定
let parseBody = (text) => {
    try {
        return JSON.parse(text)
    }
    catch (err) {
        return text
    }
}


//getErrCode, 未取得回應之代碼: 逾時中止者'ERR_CANCELED'; 已收到回應標頭而收本體時連線中斷者'ERR_BAD_RESPONSE'; 轉址次數超過上限者'ERR_FR_TOO_MANY_REDIRECTS';
//其餘取錯誤之cause(或錯誤本身)之字串code, 再依ERR_CODES對應; 無代碼者null. received為是否已收到回應標頭
let getErrCode = (err, aborted, received) => {
    if (aborted) {
        return 'ERR_CANCELED'
    }
    let code = get(err, 'cause.code', get(err, 'code', null))
    if (received && code === 'UND_ERR_SOCKET') {
        return 'ERR_BAD_RESPONSE'
    }
    if (get(err, 'cause.message') === 'redirect count exceeded') {
        return 'ERR_FR_TOO_MANY_REDIRECTS'
    }
    if (typeof code !== 'string') {
        return null
    }
    return Object.prototype.hasOwnProperty.call(ERR_CODES, code) ? ERR_CODES[code] : code
}


//requestOnce, 以Node內建之fetch送出一次GET; 自送出至收完回應超過timeRequest即中止, 任何HTTP狀態皆回傳回應而不拋(3xx依fetch之預設跟隨)
//成功收完回應時response為{ status, headers(Headers), data, url(最終網址) }, err為null; 否則response為null, err只帶代碼{ code }(不含網址)
//data: body未給時為本體之文字經parseBody; body為'buffer'時為本體之原始位元組(Buffer, 供壓縮檔等二進位之回應)
let requestOnce = async (endpoint, params, timeRequest, body) => {
    let ac = new AbortController()
    let timer = setTimeout(() => {
        ac.abort()
    }, timeRequest)
    let res = null
    try {
        let r = buildRequest(endpoint, params)
        res = await fetch(r.url, { headers: r.headers, signal: ac.signal })
        let data = body === 'buffer' ? Buffer.from(await res.arrayBuffer()) : parseBody(await res.text())
        return { response: { status: res.status, headers: res.headers, data, url: res.url }, err: null, aborted: false }
    }
    catch (err) {
        return { response: null, err: { code: getErrCode(err, ac.signal.aborted, res !== null) }, aborted: ac.signal.aborted }
    }
    finally {
        clearTimeout(timer)
    }
}


/**
 * K線回應之一列是否合格(內部使用)：為陣列且至少11欄(輸出所用之欄)，第0~6欄皆為合格之數值(見isKlineNum，合併時亦以其判定)，其中開盤時間(第0欄)與收盤時間(第6欄)為0起之毫秒時間戳，成交金額、筆數、主動買入量與額(第7~10欄)不為空，其為數值者前後亦不得帶空白。
 * 第7~10欄不檢查是否為數值：指數類之K線無此數據，其值由交易所填(溢價指數為0)，無法由既有之資料確定恆為數字；空者則不收，因分段檔之空欄即視為不完整(見checkDataComplete)。
 *
 * @function isKlineRow
 * @param {*} v - 回應之一列
 * @returns {Boolean} 回傳是否合格
 */
let isKlineRow = (v) => {
    if (!isarr(v) || v.length < 11) {
        return false
    }
    let isTs = (x) => iseint(x, { use: 'timestamp', min: 0 })
    let isRest = (x) => trim(x) !== '' && (isKlineNum(x) || !isenum(x)) //不為空; 為數值者(isenum不計前後之空白)須通過同一判定
    return v.slice(0, 7).every(isKlineNum) && isTs(v[0]) && isTs(v[6]) && v.slice(7, 11).every(isRest)
}


/**
 * K線端點之2xx回應是否合格：回應為陣列且各列皆合格(見isKlineRow；含空陣列)。classifyResult未給isData時之預設。
 *
 * @function isKlineData
 * @param {*} data - 回應之內容
 * @returns {Boolean} 回傳是否合格
 */
let isKlineData = (data) => isarr(data) && data.every(isKlineRow)


/**
 * 將一次請求之結果分類。
 * kind：'ok'(HTTP 2xx且回應合格：未給isData時為K線之形狀，即回應為陣列、各列皆合格，含空陣列；見isKlineData)、'invalidResponse'(HTTP 2xx而回應不合格，例如代理或防火牆之HTML頁面)、'rateLimited'(429)、'banned'(418)、'blocked'(403)、'badRequest'(400，交易對、週期或參數有誤)、'httpError'(其餘之HTTP狀態)、'timeout'(逾時)、'network'(連線錯誤等無回應)。
 *
 * @function classifyResult
 * @param {Object} rr - requestOnce之回傳{ response, err, aborted }，response為{ status, headers(Headers，讀Retry-After), data, url }，err為{ code }
 * @param {Function} [isData=isKlineData] - 判定2xx回應之內容是否合格之函數(data) => Boolean，未給時為K線之形狀(isKlineData)；資金費率等物件之陣列之端點另給其判定函數
 * @returns {Object} 回傳物件 { kind, httpStatus, code, retryAfter, retry }，code為交易所錯誤回應之數字代碼(無則null)，retryAfter為Retry-After之毫秒數(無、不合文法或日期不存在則null)，retry為是否重試
 */
let classifyResult = (rr, isData = isKlineData) => {
    if (rr.err) {
        let code = get(rr.err, 'code', null)
        if (typeof code !== 'string') {
            code = null
        }
        let isTimeout = rr.aborted || code === 'ECONNABORTED' || code === 'ETIMEDOUT'
        return {
            kind: isTimeout ? 'timeout' : 'network',
            httpStatus: null,
            code,
            retryAfter: null,
            retry: true,
        }
    }
    let response = rr.response
    let s = response.status
    let data = response.data
    if (s >= 200 && s < 300) {
        if (isData(data)) {
            return { kind: 'ok', httpStatus: s, code: null, retryAfter: null, retry: false }
        }
        return { kind: 'invalidResponse', httpStatus: s, code: null, retryAfter: null, retry: true }
    }
    let code = get(data, 'code', null)
    if (!Number.isSafeInteger(code)) {
        code = null
    }
    let retryAfter = parseRetryAfter(response.headers.get('retry-after')) //重複之標頭由Headers以', '串接, 只看第一項
    if (s === 429) {
        return { kind: 'rateLimited', httpStatus: s, code, retryAfter, retry: true }
    }
    if (s === 418) {
        return { kind: 'banned', httpStatus: s, code, retryAfter, retry: false }
    }
    if (s === 403) {
        return { kind: 'blocked', httpStatus: s, code, retryAfter, retry: true }
    }
    if (s === 400) {
        return { kind: 'badRequest', httpStatus: s, code, retryAfter, retry: false }
    }
    return { kind: 'httpError', httpStatus: s, code, retryAfter, retry: s >= 500 }
}


//KLINE_SHAPE, K線端點之回應形狀(各列合格)與2xx回應後之頻率節制(等待100毫秒; 幣安limit: 2400 requests per minute)
let KLINE_SHAPE = {
    isData: isKlineData,
    afterOk: () => delay(100),
}


/**
 * 以重試取得一次請求之合格回應(內部使用；K線端點經requestKlines，資金費率端點另給形狀)。
 * 第i次重試前等待timeRetry*3^(i-1)毫秒(不超過timeRetryMax)；429附Retry-After者改等其值，超過timeRetryMax則不再重試。
 * 418(IP封鎖)、429而不再重試(超過上限或用盡重試)、或403(防火牆封鎖)用盡重試時於ctx.halted標記，令呼叫端停止送出本次執行之後續請求(續送會延長封鎖)。
 * 2xx回應之後呼叫shape.afterOk(K線為等待100毫秒，同既有之頻率節制；未給則不等)；ctx.reachable於取得任何合格之2xx回應時設為true(同一端點於本次執行有正常回答，供呼叫端判定錯誤回應是否算有效觀察)。
 *
 * @async
 * @function requestRows
 * @param {String} endpoint - 端點
 * @param {Object} params - 查詢參數
 * @param {Object} fo - getFetchOpts之回傳
 * @param {Object} [ctx={}] - 本次執行之狀態 { reachable, halted, haltKind }
 * @param {Object} [hooks={}] - { onAttempt(response, c), log(msg) }，onAttempt於每次請求後呼叫
 * @param {Object} [shape=KLINE_SHAPE] - 端點之形狀 { isData(data, params), afterOk(), send(request), body }：isData判定2xx回應之內容是否合格(不合格為'invalidResponse'而重試)；afterOk於每次2xx回應後呼叫並等待其完成(null則不呼叫)；send選填，給了則每次請求(含重試)皆經send(request)送出(request為送出一次請求之函數)，供端點節制送出之頻率，未給則直接送出；body選填，'buffer'時回應之內容為原始位元組(Buffer，供公開資料檔之zip)，未給時同既有(文字經JSON解析)
 * @returns {Promise} resolve回傳 { kind, httpStatus, code, attempts, response, data }，kind見classifyResult，data於kind為'ok'時為回應之內容，否則為null
 */
let requestRows = async (endpoint, params, fo, ctx = {}, hooks = {}, shape = KLINE_SHAPE) => {
    let isData = (data) => shape.isData(data, params)
    let request = () => requestOnce(endpoint, params, fo.timeRequest, shape.body)
    let attempts = 0
    let c = null
    let rr = null
    let i = 0
    while (true) {
        rr = shape.send ? await shape.send(request) : await request()
        attempts++
        c = classifyResult(rr, isData)
        if (c.kind === 'ok') {
            ctx.reachable = true
        }
        if (hooks.onAttempt) {
            hooks.onAttempt(rr.response, c)
        }
        if (rr.response && rr.response.status >= 200 && rr.response.status < 300) {
            if (shape.afterOk) {
                await shape.afterOk()
            }
        }
        if (c.kind === 'ok') {
            break
        }
        if (c.kind === 'banned') {
            ctx.halted = true
            ctx.haltKind = c.kind
            break
        }
        if (!c.retry) {
            break
        }
        if (c.kind === 'rateLimited' && c.retryAfter !== null && c.retryAfter > fo.timeRetryMax) {
            ctx.halted = true
            ctx.haltKind = c.kind
            break
        }
        if (i >= fo.retryTimes) {
            if (c.kind === 'rateLimited' || c.kind === 'blocked') {
                ctx.halted = true
                ctx.haltKind = c.kind
            }
            break
        }
        i++
        let w = Math.min(fo.timeRetry * Math.min(3 ** (i - 1), fo.timeRetryMax), fo.timeRetryMax) //倍數先封頂再乘: 重試約650次後倍數為Infinity, 乘以timeRetry 0得NaN
        if (c.kind === 'rateLimited' && c.retryAfter !== null) {
            w = c.retryAfter
        }
        if (hooks.log) {
            hooks.log(`retry ${i}/${fo.retryTimes} after ${w}ms, kind[${c.kind}] status[${c.httpStatus}]`)
        }
        await timers.sleep(w)
    }
    return {
        kind: c.kind,
        httpStatus: c.httpStatus,
        code: c.code,
        attempts,
        response: rr.response,
        data: c.kind === 'ok' ? rr.response.data : null,
    }
}


/**
 * 以重試取得一段K線之回應(內部使用)：requestRows配K線之形狀(回應為陣列且各列皆合格，見isKlineData；2xx回應之後等待100毫秒)。
 *
 * @async
 * @function requestKlines
 * @param {String} endpoint - K線端點
 * @param {Object} params - 查詢參數
 * @param {Object} fo - getFetchOpts之回傳
 * @param {Object} [ctx={}] - 本次執行之狀態 { reachable, halted, haltKind }
 * @param {Object} [hooks={}] - { onAttempt(response, c), log(msg) }，onAttempt於每次請求後呼叫
 * @returns {Promise} resolve回傳 { kind, httpStatus, code, attempts, response, data }，kind見classifyResult，data於kind為'ok'時為回應陣列，否則為null
 */
let requestKlines = (endpoint, params, fo, ctx, hooks) => requestRows(endpoint, params, fo, ctx, hooks, KLINE_SHAPE)


export { FETCH_OPTS, readFetchOpts, getFetchOpts, isKlineData, classifyResult, requestRows, requestKlines }
export default requestKlines
