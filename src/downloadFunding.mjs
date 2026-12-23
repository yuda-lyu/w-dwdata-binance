import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import map from 'lodash-es/map.js'
import isarr from 'wsemi/src/isarr.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import pmKeyMutex from 'wsemi/src/pmKeyMutex.mjs'
import timers from './timers.mjs'
import { requestRows } from './requestKlines.mjs'
import { reDec, reRateType, rateTypeOf, fundingKey, checkStr, checkEndpoint, checkTime, checkTimeMs, readTimeZone, readRunOpts } from './fundingCommon.mjs'
import { getNetReader } from './opts.mjs'


ot.extend(utc)
ot.extend(timezone)


/**
 * 資金費率之一筆是否合格：一般物件(wsemi之isPlainObj，陣列、函數、類別實例皆否)，fundingTime為非負之安全整數(毫秒)，fundingRate為十進位數字字串，markPrice未給、null、空字串或十進位數字字串(早期之筆為空字串)，rateType未給、null或英文字母之字串。
 *
 * @function isFundingRow
 * @param {*} v - 一筆
 * @returns {Boolean} 回傳是否合格
 */
let isFundingRow = (v) => {
    if (!isPlainObj(v)) {
        return false
    }
    if (!Number.isSafeInteger(v.fundingTime) || v.fundingTime < 0) {
        return false
    }
    if (typeof v.fundingRate !== 'string' || !reDec.test(v.fundingRate)) {
        return false
    }
    let mp = v.markPrice
    if (mp !== undefined && mp !== null && !(typeof mp === 'string' && (mp === '' || reDec.test(mp)))) {
        return false
    }
    let rt = v.rateType
    if (rt !== undefined && rt !== null && !(typeof rt === 'string' && reRateType.test(rt))) {
        return false
    }
    return true
}


/**
 * 資金費率端點之2xx回應是否合格：陣列(含空陣列)、筆數不超過params.limit、各筆合格(isFundingRow)、fundingTime不遞減且皆在[params.startTime, params.endTime]內，同一fundingTime之各筆之rateType須相異(一般與特別之資金費率可同時刻)。不合格者分類為'invalidResponse'而重試。
 *
 * @function isFundingData
 * @param {*} data - 回應之內容
 * @param {Object} params - 該次請求之查詢參數 { startTime, endTime, limit }
 * @returns {Boolean} 回傳是否合格
 */
let isFundingData = (data, params) => {
    if (!isarr(data) || data.length > params.limit) {
        return false
    }
    let prev = -Infinity
    let types = new Set() //目前時刻已出現之費率種類
    for (let v of data) {
        if (!isFundingRow(v)) {
            return false
        }
        let t = v.fundingTime
        if (t < prev || t < params.startTime || t > params.endTime) {
            return false
        }
        if (t !== prev) {
            types.clear()
        }
        let rt = rateTypeOf(v.rateType)
        if (types.has(rt)) {
            return false
        }
        types.add(rt)
        prev = t
    }
    return true
}


//fundingPace, 資金費率端點之頻率節制狀態(行程內共用, 交易所之限額以IP計): last為最近一次請求結束之時刻(毫秒); 為可替換之物件屬性, 供測試重置
let fundingPace = {
    last: null,
}

//paceQueue, 行程內之請求排隊(同一鍵之工作逐一執行; 資金費率之鍵為'funding', 公開資料檔之metrics為'metrics')
let paceQueue = pmKeyMutex()


/**
 * 依gap節制請求之送出(內部使用；資金費率，與公開資料檔之metrics各用一組狀態與佇列)：gap大於0時行程內同一佇列之請求排隊逐一送出，每次送出與同一佇列之前一次請求結束至少相隔gap毫秒(經timers.sleep；時鐘倒退時至多等gap)；gap為0不排隊、不等待。
 *
 * @async
 * @function paceRequest
 * @param {Number} gap - 相隔毫秒數
 * @param {Function} request - 送出一次請求之函數
 * @param {Object} [pace=fundingPace] - 節制狀態 { last }(最近一次請求結束之時刻)；未給為資金費率之狀態
 * @param {String} [key='funding'] - 佇列之鍵；未給為資金費率之佇列
 * @returns {Promise} 回傳request之結果
 */
let paceRequest = async (gap, request, pace = fundingPace, key = 'funding') => {
    let send = async () => {
        try {
            return await request()
        }
        finally {
            pace.last = Date.now()
        }
    }
    if (gap === 0) {
        return send()
    }
    return paceQueue(key, async () => {
        if (pace.last !== null) {
            let w = pace.last + gap - Date.now()
            if (w > 0) {
                await timers.sleep(Math.min(w, gap))
            }
        }
        return send()
    })
}


/**
 * 分頁取得[startMs, endMs]內之資金費率(內部使用，供downloadFunding與saveFunding)。
 * 起點小於1者以1送出(交易所把startTime為0當成未給而回最近之筆)。每頁送 { symbol, startTime, endTime, limit }；交易所之startTime含端點，下一頁之startTime為該頁末筆之fundingTime(同一時刻之其餘筆不遺漏)，已取得之筆(同時刻同費率種類)略過；整頁皆已取得時(整頁為同一時刻之各費率種類)改自末筆時刻加1。某頁之筆數不足limit即為取完。
 * 每次請求(含重試)依fu.timeRequestGap節制(見paceRequest)；各頁沿用requestRows之重試、逾時、分類與停止(418、429超過上限或用盡重試、403用盡重試)；任一頁失敗即停止，已取得之各頁(自起點起連續無缺)仍回傳。
 *
 * @async
 * @function fetchFundingRows
 * @param {String} endpoint - 資金費率端點
 * @param {String} symbol - 交易對
 * @param {Number} startMs - 起點毫秒(含)
 * @param {Number} endMs - 終點毫秒(含)
 * @param {Object} fo - 重試與逾時 { retryTimes, timeRetry, timeRetryMax, timeRequest }
 * @param {Object} fu - { limit, timeRequestGap }
 * @param {Object} [hooks={}] - 見requestRows
 * @returns {Promise} resolve回傳 { rows, complete, pages, attempts, startTime, endTime, fail }，rows為交易所之原始各筆(依時刻不遞減、不重複)，complete為是否取完，fail於未取完時為 { kind, httpStatus, code, attempts, startTime, page }(page為失敗之頁序，自1起)，否則為null
 */
let fetchFundingRows = async (endpoint, symbol, startMs, endMs, fo, fu, hooks = {}) => {
    let shape = {
        isData: isFundingData,
        afterOk: null,
        send: (request) => paceRequest(fu.timeRequestGap, request),
    }
    let ctx = {}
    let startTime = Math.max(1, startMs)
    let s = startTime
    let rows = []
    let got = new Set()
    let pages = 0
    let attempts = 0
    let fail = null
    while (s <= endMs) {
        let params = { symbol, startTime: s, endTime: endMs, limit: fu.limit }
        let d = await requestRows(endpoint, params, fo, ctx, hooks, shape)
        pages++
        attempts += d.attempts
        if (d.kind !== 'ok') {
            fail = { kind: d.kind, httpStatus: d.httpStatus, code: d.code, attempts: d.attempts, startTime: s, page: pages }
            break
        }
        let n = 0
        for (let v of d.data) {
            let k = fundingKey(v.fundingTime, v.rateType)
            if (!got.has(k)) {
                got.add(k)
                rows.push(v)
                n++
            }
        }
        if (d.data.length < fu.limit) {
            break //末頁不足上限即為取完
        }
        let last = d.data[d.data.length - 1].fundingTime
        s = n > 0 ? last : last + 1
    }
    return { rows, complete: fail === null, pages, attempts, startTime, endTime: endMs, fail }
}


//getFundingHooks, 各次請求之訊息: 不合格之回應各印一行; useShowLog時印重試(訊息不含網址)
let getFundingHooks = (symbol, useShowLog) => {
    let log = null
    if (useShowLog) {
        log = (msg) => {
            console.log(`get funding-data for symbol[${symbol}] ${msg}`)
        }
    }
    return {
        onAttempt: (response, c) => {
            if (c.kind === 'invalidResponse') {
                console.log(`invalid funding response for symbol[${symbol}]`)
            }
        },
        log,
    }
}


//logFundingFail, 未取完時之訊息
let logFundingFail = (symbol, fail) => {
    console.log(`can not get funding-data for symbol[${symbol}]`, `kind[${fail.kind}] status[${fail.httpStatus}] code[${fail.code}] attempts[${fail.attempts}] page[${fail.page}]`)
}


/**
 * 交易所之一筆轉為回傳之一筆(內部使用)：{ time, timeMs, rate, rateText, markPrice, rateType }。
 *
 * @function toFundingRecord
 * @param {Object} v - 交易所之一筆(已經isFundingRow檢查)
 * @param {String} timeZone - 時間字串之時區
 * @returns {Object} 回傳物件，time為依timeZone之'YYYY-MM-DDTHH:mm:ss'(毫秒捨去；結算時刻常晚於整點，精確時刻見timeMs)，rate為費率數值，rateText為交易所之原字串(供精確之十進位運算)，markPrice為標記價格數值(交易所給空字串或未給時為null)，rateType為費率種類(未給時為null)
 */
let toFundingRecord = (v, timeZone) => {
    let mp = v.markPrice
    return {
        time: ot.tz(v.fundingTime, timeZone).format('YYYY-MM-DDTHH:mm:ss'),
        timeMs: v.fundingTime,
        rate: Number(v.fundingRate),
        rateText: v.fundingRate,
        markPrice: isestr(mp) ? Number(mp) : null,
        rateType: isestr(v.rateType) ? v.rateType : null,
    }
}


/**
 * 下載指定時間區間內之永續合約資金費率歷史(例如幣安'https://fapi.binance.com/fapi/v1/fundingRate')，回傳各筆。
 * 結算之間隔不固定(多數標的每8小時，部分標的或時段為4小時或1小時)、結算時刻常晚於整點(一般者數毫秒，股票類標的之特別資金費率常晚約1秒)，且同一時刻附近可有一般(Regular)與特別(Special)各一筆，故不當成K線、不以筆數判定完整：超過單頁上限(opt.limit，預設1000)者自動分頁取完，某頁不足上限即為取完(見fetchFundingRows)。
 * 時間字串依opt.timeZone解析：timeStart為起點(含)，timeEnd含該秒(至.999毫秒)；交易所把startTime為0當成未給，故起點以至少1毫秒送出。
 * 重試、逾時、回應之分類與停止同downloadData(預設重試3次，間隔1、3、9秒；418不重試；429之Retry-After超過opt.timeRetryMax或用盡重試、403用盡重試即不再送出後續之頁)；HTTP 2xx而回應不合格(非陣列，或各筆之欄位、順序、範圍不合)者重試。
 * 頻率：行程內之資金費率請求(含重試與同時進行之各次呼叫)排隊逐一送出，每次送出與前一次請求結束至少相隔opt.timeRequestGap毫秒(預設3500)；交易所之限額於limit大於200時為每IP每5分鐘100次，limit不大於200時為每IP每5分鐘500次(與fundingInfo共用)。同一IP之多個行程須自行錯開。
 *
 * @async
 * @function downloadFunding
 * @param {String} endpoint - 資金費率端點(http或https網址)，例如 'https://fapi.binance.com/fapi/v1/fundingRate'
 * @param {String} symbol - 交易對，例如 'BTCUSDT'
 * @param {String} timeStart - 開始時間，格式為 'YYYY-MM-DDTHH:mm:ss'(依opt.timeZone，須為存在之日期與時刻，不早於1970-01-01T00:00:00Z)
 * @param {String} timeEnd - 結束時間，格式同timeStart(含該秒)，不得早於timeStart
 * @param {Object} [opt={}] - 可選參數設定(一般物件；undefined與null視為未給)
 * @param {*} [opt.proxy] - 已移除：給了(undefined與null以外之任何值)即拒絕'invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY'；代理為行程層級之設定，見downloadData
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時間字串之時區(IANA時區名或執行環境支援之固定偏移)；決定資料口徑，給了而無效即拒絕
 * @param {Integer} [opt.limit=1000] - 每頁筆數(2~1000)
 * @param {Integer} [opt.timeRequestGap=3500] - 相鄰兩次請求至少相隔之毫秒數(非負整數，上限2147483647；0為不節制)
 * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數(非負整數)，0代表不重試
 * @param {Integer} [opt.timeRetry=1000] - 第i次重試前等待timeRetry*3^(i-1)毫秒，每次等待不超過timeRetryMax
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限毫秒數，429之Retry-After超過此值時不再重試並停止
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時毫秒數
 * @param {Boolean} [opt.useShowLog=false] - 是否顯示各頁與重試之log
 * @param {Boolean} [opt.debug=false] - 執行參數因無效而改用預設時是否輸出警告
 * @param {Function} [opt.funLog] - 警告之出口(未給用console.warn)
 * limit、timeRequestGap、retryTimes、timeRetry、timeRetryMax、timeRequest、useShowLog為執行參數：undefined與null視為未給(用預設)，給了而無效改用預設，不拋錯；整數類接受數字字串並轉為數值。
 * @returns {Promise} 回傳Promise，resolve回傳各筆之陣列(依時刻不遞減；區間內無資料時為空陣列)，各筆為 { time, timeMs, rate, rateText, markPrice, rateType }(見toFundingRecord)；任一頁重試後仍失敗時為undefined(不回傳不完整之結果)；endpoint、symbol、timeStart、timeEnd、opt、opt.timeZone無效時於任何連網前reject，訊息依'invalid <名稱>: must <規則>'且不帶輸入值
 * @example
 *
 * import WDwdataBinance from './src/WDwdataBinance.mjs'
 *
 * let wdd = WDwdataBinance()
 * let rs = await wdd.downloadFunding('https://fapi.binance.com/fapi/v1/fundingRate', 'BTCUSDT', '2020-01-01T00:00:00', '2020-01-03T23:59:59', { timeZone: 'UTC' })
 * console.log(rs.length, rs[0])
 * // => 9 { time: '2020-01-01T00:00:00', timeMs: 1577836800000, rate: -0.00012359, rateText: '-0.00012359', markPrice: null, rateType: 'Regular' }
 *
 */
let downloadFunding = async (endpoint, symbol, timeStart, timeEnd, opt = {}) => {
    let d = await downloadFundingDetail(endpoint, symbol, timeStart, timeEnd, opt)
    return d.result
}


/**
 * 同downloadFunding，另回傳分頁之結果(內部使用)。
 *
 * @async
 * @function downloadFundingDetail
 * @param {String} endpoint - 同downloadFunding
 * @param {String} symbol - 同downloadFunding
 * @param {String} timeStart - 同downloadFunding
 * @param {String} timeEnd - 同downloadFunding
 * @param {Object} [opt={}] - 同downloadFunding
 * @returns {Promise} resolve回傳 { result, complete, pages, attempts, startTime, endTime, fail }，result同downloadFunding之回傳，其餘見fetchFundingRows
 */
let downloadFundingDetail = async (endpoint, symbol, timeStart, timeEnd, opt = {}) => {

    //check
    checkEndpoint(endpoint)
    checkStr(symbol, 'symbol')
    checkTime(timeStart, 'timeStart')
    checkTime(timeEnd, 'timeEnd')
    let rd = getNetReader('downloadFunding', opt)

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
    let { fo, fu, useShowLog } = readRunOpts('downloadFunding', rd)

    let d = await fetchFundingRows(endpoint, symbol, startMs, endMs, fo, fu, getFundingHooks(symbol, useShowLog))
    if (!d.complete) {
        logFundingFail(symbol, d.fail)
    }
    if (useShowLog) {
        console.log(`get funding-data for symbol[${symbol}] pages[${d.pages}] n[${d.rows.length}]${d.complete ? '' : ' incomplete'}`)
    }

    return {
        result: d.complete ? map(d.rows, (v) => toFundingRecord(v, timeZone)) : undefined,
        complete: d.complete,
        pages: d.pages,
        attempts: d.attempts,
        startTime: d.startTime,
        endTime: d.endTime,
        fail: d.fail,
    }
}


export { isFundingRow, isFundingData, fundingPace, paceRequest, fetchFundingRows, getFundingHooks, logFundingFail, toFundingRecord, downloadFundingDetail }
export default downloadFunding
