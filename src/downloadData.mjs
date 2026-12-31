import map from 'lodash-es/map.js'
import size from 'lodash-es/size.js'
import join from 'lodash-es/join.js'
import isbol from 'wsemi/src/isbol.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import { readFetchOpts, requestKlines } from './requestKlines.mjs'
import { checkZoneName } from './intervals.mjs'
import { getNetReader, isTimeText, isTimeMs } from './opts.mjs'
import maskRequestUrl from './maskRequestUrl.mjs'
import { ms2time, isTimeInput, timeInput2ms } from './timeZone.mjs'


//msgTime, timeStart與timeEnd無效時之固定訊息(寫法、不存在、上下限同一則, 不帶輸入值)
let msgTime = (name) => `invalid ${name}: must be a date or time string YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss[.SSS]] (a time may end with Z or an offset such as +08:00) from 1970-01-01T00:00:00Z to 9999-12-31T23:59:59.999Z`


/**
 * 下載指定時間區間內的 K 線數據(Kline)，並可選擇轉為 CSV 格式輸出。
 * 某根K線若於擷取當下尚未收棒，其結束時間改為擷取時刻；此僅為提示，不保證其餘各根已定稿(幣安於名目收棒後仍可能短暫回傳非定稿值)，亦非判定未收棒之充要條件(幣安停機時段之歷史K線結束時間本即早於名目收棒)。
 * 回應若非陣列(例如HTML頁面或錯誤物件)，或其中有任一不合格之列(非陣列、不足11欄、開盤或收盤時間非毫秒時間戳、開高低收量非數字、成交金額等四欄為空、數值前後帶空白；數值可為科學記號如'1e-7')，整個回應無效；空陣列為有效(無數據)。
 * 請求失敗時重試(預設3次，間隔1、3、9秒)：連線錯誤、逾時(opt.timeRequest，預設30秒)、HTTP 5xx、429(有Retry-After且不超過opt.timeRetryMax時依之)、403、HTTP 2xx而回應無效；HTTP 400與其餘4xx不重試，418(IP封鎖)不重試。請求成功時不多送請求、不多等待。
 * 未取得回應(各種失敗，含重試用盡仍不合格之回應)時印一行 'can not get k-data for symbol[...] kind[...] status[...] code[...] attempts[...]'。
 * 無數據(含回應不合格與重試後仍失敗)時印 url 訊息，內容為曾取得2xx回應之最終(轉址後)請求網址(未取得者為空白)，經遮罩：網址帳密與憑證鍵值對以***取代，查詢字串中本套件自組之symbol、interval、startTime、endTime、limit以外之各值以***取代(參數名稱保留)；協定、主機與路徑照常顯示(路徑內之秘密不遮)。
 *
 * @async
 * @function downloadData
 * @param {string} endpoint - API 端點 URL，例如 'https://api.binance.com/api/v3/klines'
 * @param {string} symbol - 幣種對，例如 'BTCUSDT'
 * @param {string} timeStart - 開始時間，為日期'YYYY-MM-DD'(即其00:00)或時刻'YYYY-MM-DDTHH:mm'、'YYYY-MM-DDTHH:mm:ss'、'YYYY-MM-DDTHH:mm:ss.SSS'(日期與時刻間可為一個空白)。時刻尾端帶'Z'或'±hh:mm'(如'2024-01-01T00:00:00+08:00')者依其時差換算，與opt.timeZone無關；不帶者(含日期)依opt.timeZone。須為存在之日期與時刻('2024-02-30'、'24:00'無效)，文字之年份與換算後之時刻皆不得早於1970(1970-01-01T00:00:00Z)，換算後之時刻不得晚於9999-12-31T23:59:59.999Z(帶不帶時差相同)；其他寫法(如'Nov 14 2023'、'11/14/2023'、'20231114')與非字串皆無效。無效即拒絕'invalid timeStart: must be a date or time string YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss[.SSS]] ...'(不帶輸入值，先於任何連網)。不帶時差而opt.timeZone有日光節約時間者，春季跳過之時刻往後推移該時段之長度(America/New_York之02:30為03:30)，秋季重複之時刻恆取較早者(要指定較晚者請帶時差)
 * @param {string} timeEnd - 結束時間，寫法、換算與上下限同timeStart，否則拒絕'invalid timeEnd: ...'
 * @param {string} interval - K 線資料間隔時間，例如 '1m', '5m', '1h' 等
 * @param {Object} [opt={}] - 可選參數設定(一般物件；undefined與null視為未給，其餘拒絕'invalid opt: must be a readable object')
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時間字串與 epoch 互轉所用的固定時區（IANA 時區名，如 'UTC'、'Asia/Taipei'），與下載機器本地時區脫鉤，確保跨機器產出的時間標籤一致；決定資料口徑，undefined與null視為未給(用預設)，給了而無效(非字串、空字串、執行環境之Intl不支援之時區名)即拒絕'invalid opt.timeZone: must be a non-empty string'或'invalid opt.timeZone: must be an IANA time zone name on this runtime, e.g. ...'(不帶輸入值，先於任何連網)
 * @param {*} [opt.proxy] - 已移除：給了(undefined與null以外之任何值)即拒絕'invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY'(先於任何連網)。請求以執行環境內建之fetch送出，代理改為行程層級之設定：以環境變數NODE_USE_ENV_PROXY=1(Node 24)或啟動參數--use-env-proxy啟用，再以HTTPS_PROXY、HTTP_PROXY指定代理、NO_PROXY指定不經代理之主機；未啟用時不理會HTTPS_PROXY等變數
 * @param {boolean} [opt.useConvertToCsv=true] - 是否將結果轉換為 CSV 字串格式
 * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數(非負整數)，0代表不重試
 * @param {Integer} [opt.timeRetry=1000] - 第i次重試前等待timeRetry*3^(i-1)毫秒(預設1、3、9秒；非負整數，上限2147483647)，每次等待不超過timeRetryMax
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限毫秒數(非負整數，上限2147483647)，429之Retry-After超過此值時不再重試
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時毫秒數(正整數，上限2147483647，自送出至收完回應)
 * @param {boolean} [opt.useShowLog=false] - 是否顯示重試之log
 * 重試與逾時之選項(retryTimes、timeRetry、timeRetryMax、timeRequest)為執行參數：undefined與null視為未給(用預設)，給了而無效(非整數、Infinity、'0x10'、負數、超出範圍等)改用預設，不拋錯；整數類接受數字字串並轉為數值(如'3'即3)。
 * @returns {Promise} 回傳Promise，resolve回傳解析後的 K 線資料陣列，或轉為 CSV 字串（依 useConvertToCsv 而定），無數據或重試後仍失敗時為undefined
 * @example
 *
 * import WDwdataBinance from './src/WDwdataBinance.mjs'
 *
 * function test() {
 *
 *     //wdd
 *     let wdd = WDwdataBinance()
 *
 *     //BTC
 *     let name = 'BTC'
 *
 *     //price
 *     let type = 'price'
 *
 *     //幣安API的klines
 *     let endpoint = 'https://api.binance.com/api/v3/klines'
 *
 *     //BTCUSDT交易對
 *     let symbol = 'BTCUSDT'
 *
 *     //p
 *     let p = wdd.syncData(name, type, endpoint, symbol, { useShowLog: true })
 *
 *     //run
 *     p.run()
 *
 * }
 * test()
 * //get BTC price ts[2020-01-02T11:00:00] -> te[2020-01-02T11:59:59] downloading...
 * //get BTC price ts[2020-01-02T11:00:00] -> te[2020-01-02T11:59:59] finish
 * //get BTC price ts[2020-01-02T12:00:00] -> te[2020-01-02T12:59:59] downloading...
 * //get BTC price ts[2020-01-02T12:00:00] -> te[2020-01-02T12:59:59] finish
 * //get BTC price ts[2020-01-02T13:00:00] -> te[2020-01-02T13:59:59] downloading...
 * //continuing...
 *
 */
let downloadData = async (endpoint, symbol, timeStart, timeEnd, interval, opt = {}) => {
    let d = await downloadDataDetail(endpoint, symbol, timeStart, timeEnd, interval, opt)
    return d.result
}


/**
 * 同downloadData，另回傳請求之結果(內部使用，供saveData分類與記錄)。
 *
 * @async
 * @function downloadDataDetail
 * @param {string} endpoint - 同downloadData
 * @param {string} symbol - 同downloadData
 * @param {string} timeStart - 同downloadData
 * @param {string} timeEnd - 同downloadData
 * @param {string} interval - 同downloadData
 * @param {Object} [opt={}] - 同downloadData
 * @param {Object} [ctx={}] - 本次執行之狀態 { reachable, halted, haltKind }，見requestKlines
 * @param {Object|null} [range=null] - 請求之起訖毫秒 { startMs, endMs }，給了則不由timeStart、timeEnd換算(秋季重複之時段無法以牆鐘字串表示其第二次出現)；null代表由timeStart、timeEnd換算
 * @returns {Promise} resolve回傳 { result, kind, httpStatus, code, attempts, opens, startTime, endTime }，result同downloadData之回傳，opens為回應各列之開盤毫秒(kind為'ok'時，否則null)，startTime與endTime為請求之起訖毫秒
 */
let downloadDataDetail = async (endpoint, symbol, timeStart, timeEnd, interval, opt = {}, ctx = {}, range = null) => {

    //check
    if (!isestr(endpoint)) {
        throw new Error('invalid endpoint')
    }

    //check
    if (!isestr(symbol)) {
        throw new Error('invalid symbol')
    }

    //check, 寫法合格、為存在之日期與時刻, 且通過時間下限之文字判定(換算判定須timeZone, 見下)
    if (!isTimeInput(timeStart) || !isTimeText(timeStart)) {
        throw new Error(msgTime('timeStart'))
    }

    //check
    if (!isTimeInput(timeEnd) || !isTimeText(timeEnd)) {
        throw new Error(msgTime('timeEnd'))
    }

    //check
    if (!isestr(interval)) {
        throw new Error('invalid interval')
    }

    //rd, opt本身與已移除之opt.proxy(無效即拋, 先於任何連網); 其餘之鍵皆經rd讀取(每鍵只讀一次)
    let rd = getNetReader('downloadData', opt)

    //fo, 重試與逾時之選項, 給了而無效改用預設(不拋)
    let fo = readFetchOpts(rd)

    //timeZone, 決定時間標示與請求之起訖毫秒(資料口徑), 給了而無效即拋(先於任何連網)
    let timeZone = rd.strict('timeZone', 'Asia/Taipei', isestr, 'a non-empty string')
    checkZoneName(timeZone)

    //useConvertToCsv, 輸出格式(給了而非布林改用預設true)
    let useConvertToCsv = rd('useConvertToCsv', true, isbol, 'a boolean', 'true')

    //useShowLog
    let useShowLog = rd('useShowLog', false, isbol, 'a boolean', 'false')

    //limit, 0.5d=0.5*24*60=720筆分鐘數據/每半天
    let limit = 1000 //每次請求的資料點數量, 最高1000

    //startTime
    let startTime = range === null ? timeInput2ms(timeStart, timeZone) : range.startMs
    // console.log('timeStart', timeStart)
    // console.log('startTime', startTime)

    //endTime
    let endTime = range === null ? timeInput2ms(timeEnd, timeZone) : range.endMs
    // console.log('timeEnd', timeEnd)
    // console.log('endTime', endTime)

    //check, 上下限之換算判定(即送出之毫秒; 超出上限者為NaN), 先於任何連網
    if (!isTimeMs(startTime)) {
        throw new Error(msgTime('timeStart'))
    }
    if (!isTimeMs(endTime)) {
        throw new Error(msgTime('timeEnd'))
    }

    // //url
    // let url = `${endpoint}?symbol=${symbol}&interval=${interval}&startTime=${startTime}&endTime=${endTime}&limit=${limit}`
    // // console.log('url', url)

    //log, 重試之訊息(只在useShowLog)
    let log = null
    if (useShowLog) {
        log = (msg) => {
            console.log(`get k-data for symbol[${symbol}] ${msg}`)
        }
    }

    //get, 含重試與逾時; 回應須為陣列且各列皆合格(見requestKlines.mjs之isKlineData), 否則(例如HTML頁面、錯誤物件、欄數不足之列)為無效回應而重試, 用盡即視為無數據, 不得轉成無效列而覆寫既有檔案
    let url = ''
    let rs = []
    let d = await requestKlines(endpoint, {
        symbol,
        startTime,
        endTime,
        interval,
        limit,
    }, fo, ctx, {
        onAttempt: (response, c) => {
            if (c.kind === 'invalidResponse') {
                console.log(`invalid response for symbol[${symbol}]`)
            }
            if (response && response.status >= 200 && response.status < 300) {
                url = response.url //最終(轉址後)之請求網址
            }
        },
        log,
    })
    if (d.kind !== 'ok') { //未取得者一律印一行彙整(同downloadFunding、downloadMetrics), 重試用盡之無效回應亦然
        console.log(`can not get k-data for symbol[${symbol}]`, `kind[${d.kind}] status[${d.httpStatus}] code[${d.code}] attempts[${d.attempts}]`)
    }

    //opens, 回應各列之開盤毫秒
    let opens = null
    if (d.kind === 'ok') {

        //nowMs, 現在; 某根是否未收棒以毫秒比較(牆鐘字串於秋季重複之時段不遞增, 不可用以比較先後), 只有輸出之文字才換成timeZone
        let nowMs = Date.now()

        //parse
        rs = map(d.data, (v) => {
            return [
                ms2time(Number(v[0]), timeZone), //開始時間
                v[1], // 開盤價
                v[2], // 最高價
                v[3], // 最低價
                v[4], // 收盤價
                v[5], // 成交量, index無此數據
                ms2time(Math.min(Number(v[6]), nowMs), timeZone), //結束時間, 未收棒者為擷取時刻
                v[7], // 成交金額, index無此數據
                v[8], // 成交筆數, index無此數據
                v[9], // 主動買入成交量, index無此數據
                v[10], // 主動買入成交金額, index無此數據
                // v[11] // 忽略此欄位, index無此數據
            ]
        })
        opens = map(d.data, (v) => Number(v[0]))

    }

    //r
    let r = {
        result: undefined,
        kind: d.kind,
        httpStatus: d.httpStatus,
        code: d.code,
        attempts: d.attempts,
        opens,
        startTime,
        endTime,
    }

    //check
    if (size(rs) === 0) {
        console.log('url', maskRequestUrl(url))
        console.log(`invalid k-data for symbol[${symbol}]`)
        return r
    }

    //useConvertToCsv
    if (useConvertToCsv) {
        let cd = map(rs, (v) => {
            return join(v, ', ')
        })
        let cs = join(cd, '\n')
        // console.log('cs', cs)
        rs = cs
    }

    r.result = rs
    return r
}


export { downloadDataDetail }
export default downloadData
