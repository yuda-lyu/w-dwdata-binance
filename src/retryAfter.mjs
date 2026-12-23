import istime from 'wsemi/src/istime.mjs'


let DAY3 = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)'
let DAY_LONG = '(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)'
let MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
let MON = `(${MONTHS.join('|')})`
let TOD = '(\\d{2}):(\\d{2}):(\\d{2})'
let END = '[ \\t]*(?:,|$)' //一項之後須為結尾或逗號(重複之標頭由Headers以', '串接)


//各寫法自字串起首比對第一項(RFC 9110 §10.2.3、§5.6.7; 名稱區分大小寫)
//reSec, 非負整數秒; reImf, IMF-fixdate 'Sun, 06 Nov 1994 08:49:37 GMT'; re850, rfc850-date 'Sunday, 06-Nov-94 08:49:37 GMT'; reAsc, asctime-date 'Sun Nov  6 08:49:37 1994'(UTC)
let reSec = new RegExp(`^(\\d+)${END}`)
let reImf = new RegExp(`^${DAY3}, (\\d{2}) ${MON} (\\d{4}) ${TOD} GMT${END}`)
let re850 = new RegExp(`^${DAY_LONG}, (\\d{2})-${MON}-(\\d{2}) ${TOD} GMT${END}`)
let reAsc = new RegExp(`^${DAY3} ${MON} ( \\d|\\d{2}) ${TOD} (\\d{4})${END}`)


//toMs, 年、月名、日、時分秒(皆為字串, UTC)轉為毫秒; 日期不存在(如2月30日)或時刻超出範圍為null. 日期與時分以istime驗(istime不收秒60, 故以秒00驗, 秒另驗上限60, 即閏秒)
let toMs = (y, mon, d, hh, mm, ss) => {
    let t = `${y}-${String(MONTHS.indexOf(mon) + 1).padStart(2, '0')}-${d.trim().padStart(2, '0')}T${hh}:${mm}:00`
    if (Number(ss) > 60 || !istime(t)) {
        return null
    }
    return Date.parse(`${t}Z`) + Number(ss) * 1000
}


//year850, rfc850-date之兩位數年: 取與現在同世紀之年, 超過現在50年以上者改為上一世紀(RFC 9110 §5.6.7)
let year850 = (yy, now) => {
    let ny = new Date(now).getUTCFullYear()
    let y = Math.floor(ny / 100) * 100 + Number(yy)
    return String(y > ny + 50 ? y - 100 : y).padStart(4, '0')
}


//parseDate, HTTP日期(三種寫法)轉為毫秒, 不合文法或日期不存在為null
let parseDate = (v, now) => {
    let m = reImf.exec(v)
    if (m !== null) {
        return toMs(m[3], m[2], m[1], m[4], m[5], m[6])
    }
    m = re850.exec(v)
    if (m !== null) {
        return toMs(year850(m[3], now), m[2], m[1], m[4], m[5], m[6])
    }
    m = reAsc.exec(v)
    if (m !== null) {
        return toMs(m[6], m[1], m[2], m[3], m[4], m[5])
    }
    return null
}


/**
 * Retry-After標頭之值轉為毫秒(內部使用)：非負整數秒，或HTTP日期之三種寫法(IMF-fixdate、rfc850-date、asctime-date)。重複之標頭(以逗號串接)只看第一項，第一項不合文法時不改看其後各項。
 *
 * @function parseRetryAfter
 * @param {String|null} v - 標頭之值，無此標頭為null
 * @returns {Number|null} 回傳毫秒，過去之日期為0(位數過多之秒數為Infinity)；無標頭、不合文法(負數、小數、夾帶文字等)或日期不存在時為null(由呼叫端依退避等待)
 */
let parseRetryAfter = (v) => {
    if (typeof v !== 'string') {
        return null
    }
    let m = reSec.exec(v)
    if (m !== null) {
        return Number(m[1]) * 1000
    }
    let now = Date.now()
    let t = parseDate(v, now)
    return t === null ? null : Math.max(0, t - now)
}


export default parseRetryAfter
