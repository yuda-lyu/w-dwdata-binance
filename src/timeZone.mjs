import datems2strTZ from 'wsemi/src/datems2strTZ.mjs'
import time2msTZ from 'wsemi/src/time2msTZ.mjs'
import timeTZ2ms from 'wsemi/src/timeTZ2ms.mjs'
import isday from 'wsemi/src/isday.mjs'
import istime from 'wsemi/src/istime.mjs'
import istimems from 'wsemi/src/istimems.mjs'
import istimeTZ from 'wsemi/src/istimeTZ.mjs'
import istimemsTZ from 'wsemi/src/istimemsTZ.mjs'


//時刻(毫秒)與目標時區之牆鐘時間字串之互轉(內部使用; K線、資金費率、metrics各檔共用之單一實作): 以wsemi之datems2strTZ、time2msTZ換算(偏移取自執行環境內建之Intl),
//不經本機時間, 結果不受執行主機之時區與其日光節約影響(dayjs之時區外掛以主機本地時間中轉, 主機有日光節約者於其切換時段差1小時)


//ms2time, 毫秒(數字)轉為timeZone之牆鐘時間字串'YYYY-MM-DDTHH:mm:ss'(不足秒者捨去); 無效者(非有限數、時區無效、年份超出0000~9999)為空字串
let ms2time = (ms, timeZone) => datems2strTZ(ms, timeZone).slice(0, 19)


//ms2tag, 毫秒(數字)轉為timeZone之14位數字'YYYYMMDDHHmmss'(分段檔與月檔之檔名); 無效者為空字串
let ms2tag = (ms, timeZone) => ms2time(ms, timeZone).replace(/[-T:]/g, '')


/**
 * timeZone之牆鐘時間字串轉為毫秒(內部使用)。
 * 目標時區有日光節約者：不存在之時刻(開始時跳過之時段)往後推移該時段之長度；出現兩次之時刻(結束時重複之時段)預設取較早者，同一字串之結果不隨執行時之季節而異。
 *
 * @function time2ms
 * @param {String} t - 牆鐘時間字串'YYYY-MM-DD'、'YYYY-MM-DDTHH:mm:ss'或'YYYY-MM-DDTHH:mm:ss.SSS'(不帶時區)
 * @param {String} timeZone - 時區
 * @param {String} [disambiguation='compatible'] - 'compatible'為出現兩次之時刻取較早者；'later'為取較晚者，只供讀回分段檔時辨別第二次出現之列(不存在之時刻兩者皆往後推移)
 * @returns {Number} 回傳毫秒，無法解析者(不合格式、不存在之日期或時刻、時區無效)為NaN(不回傳null: 各呼叫端以比較判定, null會被當成0)
 */
let time2ms = (t, timeZone, disambiguation = 'compatible') => {
    let ms = time2msTZ(t, timeZone, { disambiguation })
    return ms === null ? NaN : ms
}


//MS_MAX, 9999-12-31T23:59:59.999Z之毫秒
let MS_MAX = 253402300799999


/**
 * 解析時間輸入(內部使用；downloadData之timeStart、timeEnd用)：日期'YYYY-MM-DD'，或時刻'YYYY-MM-DDTHH:mm'、'YYYY-MM-DDTHH:mm:ss'、'YYYY-MM-DDTHH:mm:ss.SSS'(日期與時刻間可為一個空白)；時刻之尾端可帶時差'Z'或'±hh:mm'。
 * 本處只把空白換為'T'並補齊秒數，日期、時刻與時差是否存在由wsemi之isday、istime、istimems、istimeTZ、istimemsTZ判定(例如'2024-02-30'、'24:00'、'+24:00'無效)。
 *
 * @function parseTimeInput
 * @param {*} v - 時間輸入
 * @returns {Object|null} 回傳 { t, hasOffset }，t為補齊秒數之字串，hasOffset為是否帶時差；非字串、其他寫法或不存在者為null
 */
let parseTimeInput = (v) => {
    if (typeof v !== 'string') {
        return null
    }
    let s = v.charAt(10) === ' ' ? `${v.slice(0, 10)}T${v.slice(11)}` : v

    //n, 尾端時差之長度; 16為時刻之最短寫法'YYYY-MM-DDTHH:mm', 不超過者之'-'屬日期
    let n = 0
    if (s.endsWith('Z')) {
        n = 1
    }
    else if (s.length > 16 && '+-'.includes(s.charAt(s.length - 6))) {
        n = 6
    }
    let body = s.slice(0, s.length - n)
    if (body.length === 16) {
        body = `${body}:00`
    }
    let hasOffset = n > 0
    let t = `${body}${s.slice(s.length - n)}`
    let ok = hasOffset ? istimeTZ(t) || istimemsTZ(t) : isday(t) || istime(t) || istimems(t)
    return ok ? { t, hasOffset } : null
}


//isTimeInput, 時間輸入之寫法與存在與否(不含上下限; 不須時區)
let isTimeInput = (v) => parseTimeInput(v) !== null


//timeInput2ms, 時間輸入轉為毫秒: 帶時差者依其時差(與timeZone無關), 不帶者依timeZone(日期為其00:00; 不存在與出現兩次之時刻同time2ms); 無效者、帶時差而換算後超出9999-12-31T23:59:59.999Z者為NaN
let timeInput2ms = (v, timeZone) => {
    let r = parseTimeInput(v)
    if (r === null) {
        return NaN
    }
    if (!r.hasOffset) {
        return time2ms(r.t, timeZone)
    }
    let ms = timeTZ2ms(r.t)
    return ms <= MS_MAX ? ms : NaN
}


export { ms2time, ms2tag, time2ms, isTimeInput, timeInput2ms }
