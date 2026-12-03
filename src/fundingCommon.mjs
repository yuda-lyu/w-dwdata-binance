import isestr from 'wsemi/src/isestr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import istime from 'wsemi/src/istime.mjs'
import { FETCH_OPTS } from './requestKlines.mjs'
import { getOffsets } from './intervals.mjs'
import { checkStr } from './checkPaths.mjs'
import { isTimeText, isTimeMs, isDayStart, readTimeSyncInterval } from './opts.mjs'


//資金費率各函數共用之欄位格式、參數檢測與選項讀取(內部使用); 失敗訊息依'invalid <名稱>: must <規則>'且不帶輸入值


//reDec, 十進位數字字串(交易所之費率與標記價格; 不收指數寫法, 免得落檔後之精確運算出錯)
let reDec = /^-?\d+(\.\d+)?$/

//reRateType, 費率種類(Regular、Special; 只收英文字母, 落檔為CSV之一欄)
let reRateType = /^[A-Za-z]{0,32}$/

//rateTypeOf, 費率種類之正規值(未給、null與空字串皆為'')
let rateTypeOf = (v) => (isestr(v) ? v : '')

//fundingKey, 一筆之識別: 結算時刻加費率種類(同一時刻可有一般與特別之資金費率各一筆)
let fundingKey = (timeMs, rateType) => `${timeMs}|${rateTypeOf(rateType)}`


//checkEndpoint, 一般參數: http或https網址(訊息不帶網址, 網址可能含帳密或權杖)
let checkEndpoint = (v) => {
    let protocol = ''
    if (isestr(v)) {
        try {
            protocol = new URL(v).protocol
        }
        catch (err) {
            protocol = ''
        }
    }
    if (protocol !== 'http:' && protocol !== 'https:') {
        throw new Error('invalid endpoint: must be an http or https URL')
    }
}

//DESC_TIME, DESC_DAY, 時間值與起始日之規則描述(時間下限見opts.mjs)
let DESC_TIME = 'a time string YYYY-MM-DDTHH:mm:ss not earlier than 1970-01-01T00:00:00Z'
let DESC_DAY = 'a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z'

//checkTime, 一般參數: 'YYYY-MM-DDTHH:mm:ss'且為存在之日期與時刻, 通過時間下限之文字判定
let checkTime = (v, name) => {
    if (!istime(v) || !isTimeText(v)) {
        throw new Error(`invalid ${name}: must be ${DESC_TIME}`)
    }
}

//checkTimeMs, checkTime之換算判定: ms為v依timeZone換算之毫秒(須先讀timeZone, 故與checkTime分兩步)
let checkTimeMs = (ms, name) => {
    if (!isTimeMs(ms)) {
        throw new Error(`invalid ${name}: must be ${DESC_TIME}`)
    }
}

//以下為決定資料口徑之選項(寫入目標opt.fdData見checkPaths.mjs之readFdData): 經getReader所得之rd以rd.strict讀取, undefined與null視為未給, 給了而無效即拋(改用預設會使資料靜默錯置、缺漏或寫到他處), 讀取拋錯亦為無效


//readTimeZone, 時區(未給為'Asia/Taipei'; 非字串或空字串、讀取拋錯即拋'invalid opt.timeZone: must be a non-empty string', 其餘檢測同getOffsets);
//給了dayStart者(readDayStart之回傳), 時區通過後另做其換算判定(00:00依該時區不早於1970-01-01T00:00:00Z), 不過即拋opt.dayStart之訊息
let readTimeZone = (rd, dayStart) => {
    let v = rd.strict('timeZone', 'Asia/Taipei', isestr, 'a non-empty string')
    getOffsets(v, dayStart)
    if (dayStart !== undefined && !isDayStart(dayStart, v)) {
        throw new Error(`invalid opt.dayStart: must be ${DESC_DAY}`)
    }
    return v
}

//readDayStart, 起始日(未給為'2020-01-01'); 此處只做文字判定, 換算判定須timeZone, 由其後之readTimeZone為之
let readDayStart = (rd) => {
    return rd.strict('dayStart', '2020-01-01', isDayStart, DESC_DAY)
}


//DESC_OPTS, 執行參數於opt.debug警告之種類描述
let DESC_OPTS = {
    retryTimes: 'an integer from 0 to 4294967295',
    timeRetry: 'an integer from 0 to 2147483647',
    timeRetryMax: 'an integer from 0 to 2147483647',
    timeRequest: 'an integer from 1 to 2147483647',
    limit: 'an integer from 2 to 1000',
    timeRequestGap: 'an integer from 0 to 2147483647',
}

//FUNDING_OPTS, 資金費率特有之請求選項: [名稱, 預設, iseint之範圍]
//limit: 每頁筆數(交易所上限1000; 下限2, 使同一時刻之一般與特別資金費率可於同一頁取得, 換頁不遺漏); timeRequestGap: 相鄰兩次請求(前一次結束至下一次送出)至少相隔之毫秒數
//交易所之限額(官方文件Get-Funding-Rate-History, 2026-11-30讀): limit > 200 為每IP每5分鐘100次, limit ≤ 200 為每IP每5分鐘500次(與fundingInfo共用); 預設limit 1000配3500毫秒(每5分鐘至多約86次)
let FUNDING_OPTS = [
    ['limit', 1000, { min: 2, max: 1000 }],
    ['timeRequestGap', 3500, { use: 'timer' }],
]

/**
 * 讀取資金費率函數(與公開資料檔之metrics函數)之執行參數(內部使用)：undefined與null視為未給，給了而無效改用預設、不拋錯(opt.debug為true時另輸出警告，出口為opt.funLog或console.warn，警告不含傳入之值)；整數類以wsemi之rd.int讀取(iseint判定，數字字串轉為數值，-0以0計)。
 *
 * @function readRunOpts
 * @param {String} fn - 函數名(決定是否讀timeSyncInterval)
 * @param {Function} rd - 該函數於入口以getReader(或getNetReader)取得之讀取函數(其tag為'w-dwdata-binance <函數名>'，用於警告)
 * @param {Array} [extraOpts=FUNDING_OPTS] - 特有之請求選項 [名稱, 預設, iseint之範圍]；未給為資金費率之FUNDING_OPTS(limit、timeRequestGap)
 * @returns {Object} 回傳物件 { fo, fu, useShowLog, timeSyncInterval }，fo為{ retryTimes, timeRetry, timeRetryMax, timeRequest }，fu為extraOpts各鍵之值(資金費率為{ limit, timeRequestGap })，timeSyncInterval僅fn為'syncFunding'或'syncMetrics'時讀取(否則undefined)
 */
let readRunOpts = (fn, rd, extraOpts = FUNDING_OPTS) => {

    //fo, 重試與逾時(預設與範圍同K線之FETCH_OPTS; netFailTimes為分段之停止條件, 資金費率任一頁失敗即停, 不適用)
    let fo = {}
    for (let [k, def, spec] of FETCH_OPTS) {
        if (k !== 'netFailTimes') {
            fo[k] = rd.int(k, def, spec, DESC_OPTS[k])
        }
    }

    //fu
    let fu = {}
    for (let [k, def, spec] of extraOpts) {
        fu[k] = rd.int(k, def, spec, DESC_OPTS[k])
    }

    //useShowLog
    let useShowLog = rd('useShowLog', false, isbol, 'a boolean', 'false')

    //timeSyncInterval, 判定同syncData(超過計時器上限者setInterval會改以1毫秒觸發, 故視為無效)
    let timeSyncInterval
    if (fn === 'syncFunding' || fn === 'syncMetrics') {
        timeSyncInterval = readTimeSyncInterval(rd)
    }

    return { fo, fu, useShowLog, timeSyncInterval }
}


export {
    reDec,
    reRateType,
    rateTypeOf,
    fundingKey,
    checkStr,
    checkEndpoint,
    checkTime,
    checkTimeMs,
    readTimeZone,
    readDayStart,
    readRunOpts
}
export default readRunOpts
