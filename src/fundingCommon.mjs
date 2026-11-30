import isPlainObject from 'lodash-es/isPlainObject.js'
import isestr from 'wsemi/src/isestr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isday from 'wsemi/src/isday.mjs'
import istime from 'wsemi/src/istime.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { FETCH_OPTS } from './requestKlines.mjs'
import { getOffsets } from './intervals.mjs'
import { checkStr, checkPathRoot } from './checkPaths.mjs'
import { readTimeSyncInterval } from './opts.mjs'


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

//checkTime, 一般參數: 'YYYY-MM-DDTHH:mm:ss'且為存在之日期與時刻; 年份限0100以後(dayjs把0000~0099年解為1900~1999, 使用之值會與給定者不同)
let checkTime = (v, name) => {
    if (!istime(v) || v.startsWith('00')) {
        throw new Error(`invalid ${name}: must be a time string YYYY-MM-DDTHH:mm:ss from the year 0100`)
    }
}

//checkOpt, opt本身: undefined與null視為未給, 其餘須為一般物件
let checkOpt = (opt) => {
    if (opt === undefined || opt === null) {
        return {}
    }
    let b = false
    try {
        b = isPlainObject(opt)
    }
    catch (err) {
        b = false //已撤銷之Proxy等
    }
    if (!b) {
        throw new Error('invalid opt: must be an object')
    }
    return opt
}


//以下三者為決定資料口徑或寫入目標之選項: undefined與null視為未給, 給了而無效即拋(改用預設會使資料靜默錯置、缺漏或寫到他處), 讀取拋錯亦為無效


//readStrict, 讀取一次選項之值
let readStrict = (opt, key, desc) => {
    try {
        return opt[key]
    }
    catch (err) {
        throw new Error(`invalid opt.${key}: must be ${desc}`)
    }
}

//readTimeZone, 時區(未給為'Asia/Taipei'; 檢測同getOffsets)
let readTimeZone = (opt, dayStart) => {
    let v = readStrict(opt, 'timeZone', 'a non-empty string')
    if (v === undefined || v === null) {
        v = 'Asia/Taipei'
    }
    getOffsets(v, dayStart)
    return v
}

//readDayStart, 起始日(未給為'2020-01-01')
let readDayStart = (opt) => {
    let desc = 'a date string YYYY-MM-DD'
    let v = readStrict(opt, 'dayStart', desc)
    if (v === undefined || v === null) {
        return '2020-01-01'
    }
    if (!isday(v)) {
        throw new Error(`invalid opt.dayStart: must be ${desc}`)
    }
    return v
}

//readFdData, 儲存之根資料夾(未給為'./data')
let readFdData = (opt) => {
    let v = readStrict(opt, 'fdData', 'a non-empty string')
    if (v === undefined || v === null) {
        return './data'
    }
    checkPathRoot(v, 'opt.fdData')
    return v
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

//getIntReader, 以wsemi之getOptReader讀整數類執行參數: 未給或無效改用預設(opt.debug時警告), 數字字串轉為數值
let getIntReader = (rd) => (key, def, spec) => {
    let v = rd(key, def, (x) => iseint(x, spec), DESC_OPTS[key], `${def}`)
    let n = typeof v === 'string' ? Number(v.trim()) : v
    return n === 0 ? 0 : n //-0以0計
}


/**
 * 讀取資金費率函數之執行參數(內部使用)：undefined與null視為未給，給了而無效改用預設、不拋錯(opt.debug為true時另輸出警告，出口為opt.funLog或console.warn，警告不含傳入之值)；整數類接受數字字串並轉為數值。
 *
 * @function readRunOpts
 * @param {String} fn - 函數名(用於警告)
 * @param {Object} opt - 設定參數(一般物件)
 * @returns {Object} 回傳物件 { fo, fu, useShowLog, timeSyncInterval }，fo為{ retryTimes, timeRetry, timeRetryMax, timeRequest }，fu為{ limit, timeRequestGap }，timeSyncInterval僅fn為'syncFunding'時讀取(否則undefined)
 */
let readRunOpts = (fn, opt) => {
    let rd = getOptReader(`w-dwdata-binance ${fn}`, opt)
    let int = getIntReader(rd)

    //fo, 重試與逾時(預設與範圍同K線之FETCH_OPTS; netFailTimes為分段之停止條件, 資金費率任一頁失敗即停, 不適用)
    let fo = {}
    for (let [k, def, spec] of FETCH_OPTS) {
        if (k !== 'netFailTimes') {
            fo[k] = int(k, def, spec)
        }
    }

    //fu
    let fu = {}
    for (let [k, def, spec] of FUNDING_OPTS) {
        fu[k] = int(k, def, spec)
    }

    //useShowLog
    let useShowLog = rd('useShowLog', false, isbol, 'a boolean', 'false')

    //timeSyncInterval, 判定同syncData(超過計時器上限者setInterval會改以1毫秒觸發, 故視為無效)
    let timeSyncInterval
    if (fn === 'syncFunding') {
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
    checkOpt,
    readStrict,
    readTimeZone,
    readDayStart,
    readFdData,
    readRunOpts
}
export default readRunOpts
