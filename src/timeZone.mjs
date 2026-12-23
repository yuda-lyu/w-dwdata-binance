import datems2strTZ from 'wsemi/src/datems2strTZ.mjs'
import time2msTZ from 'wsemi/src/time2msTZ.mjs'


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


export { ms2time, ms2tag, time2ms }
