import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import isday from 'wsemi/src/isday.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'


ot.extend(utc)
ot.extend(timezone)


//MSG_OPT, opt本身給了而非一般物件或不可讀時之訊息(跨套件規格V4; 同wsemi getOptReader之rd.strict遇此opt所拋者)
let MSG_OPT = 'invalid opt: must be a readable object'

//MSG_PROXY, opt.proxy給了時之固定訊息(不帶傳入之值)
let MSG_PROXY = 'invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY'


/**
 * 取得opt之讀取函數並檢測opt本身(內部使用；K線、資金費率與metrics之各函數於入口各取一份，其後之選項皆經此讀取函數讀，每鍵只讀一次)：讀取函數為wsemi之getOptReader(tag為'w-dwdata-binance <函數名>'；只讀一般物件之自有屬性，每鍵只取一次並快取)。
 * opt本身：undefined與null視為未給；給了而非一般物件(陣列、函數、類別實例、Map、Date、原始值；判定同wsemi之isPlainObj，不讀Symbol.toStringTag)或判型即拋錯(已撤銷之Proxy)即拋'invalid opt: must be a readable object'。本套件之各函數皆讀決定資料口徑、寫入目標或安全相關(opt.proxy)之嚴格鍵，依跨套件規格V4此類opt由嚴格讀取(rd.strict)拒之；於入口先拒，使opt本身之判定先於各鍵(檢測之順序不變)。
 *
 * @function getReader
 * @param {String} fn - 函數名(讀取函數之tag，用於警告)
 * @param {*} opt - 呼叫端之設定參數
 * @returns {Function} 回傳wsemi getOptReader之讀取函數rd
 */
let getReader = (fn, opt) => {
    let rd = getOptReader(`w-dwdata-binance ${fn}`, opt)
    if (rd.opt !== 'absent' && rd.opt !== 'object') { //'invalid'、'unreadable'(及未知之狀態, 從嚴)
        throw new Error(MSG_OPT)
    }
    return rd
}

/**
 * 會送出請求之函數(downloadData、saveData、syncData、downloadFunding、saveFunding、syncFunding)之opt(內部使用)：先getReader，再拒絕已移除之opt.proxy。
 * opt.proxy未給(undefined或null)照常；給了(任何值，含讀取拋錯)即拋：HTTP以執行環境之fetch送出，代理為行程層級之設定(NODE_USE_ENV_PROXY=1或--use-env-proxy，搭配HTTPS_PROXY、HTTP_PROXY)，忽略本鍵會使使用端誤以為已經由代理。
 *
 * @function getNetReader
 * @param {String} fn - 函數名(讀取函數之tag，用於警告)
 * @param {*} opt - 呼叫端之設定參數
 * @returns {Function} 回傳wsemi getOptReader之讀取函數rd
 */
let getNetReader = (fn, opt) => {
    let rd = getReader(fn, opt)
    if (rd.status('proxy') !== 'absent') {
        throw new Error(MSG_PROXY)
    }
    return rd
}


//以下三者為時間下限1970-01-01T00:00:00Z之單一判定(內部使用; K線、資金費率、metrics各公開入口之opt.dayStart、timeStart、timeEnd共用; 幣安之startTime、endTime為自此起算之毫秒, 更早者無效): 文字判定與換算判定皆須通過

//reYearHead, 起首之年份: 四位數字(本套件文件之寫法, 由dayjs解析)或±六位(ISO擴充年份)
let reYearHead = /^\s*([+-]\d{6}|\d{4})/

//reYearIn, 其他寫法(由原生Date解析, 例如'Nov 14 2023'、'11/14/2023')之獨立四位數字
let reYearIn = /(?<!\d)\d{4}(?!\d)/g

//isTimeText, 文字判定(先於時間函式庫解析): 帶四位數之年份且不早於1970. dayjs把0000~0099年解為1900~1999, 原生解析亦把'Jan 2 0010'解為2010年、為無年份者自行補年, 使用之值會與給定者不同
let isTimeText = (v) => {
    let m = reYearHead.exec(v)
    let ys = m ? [m[1]] : (v.match(reYearIn) || [])
    return ys.some((y) => Number(y) >= 1970)
}

//isTimeMs, 換算判定: 依該入口之時區換算所得之毫秒不為負(無法解析者為NaN, 亦不通過)
let isTimeMs = (ms) => ms >= 0

//isDayStart, opt.dayStart之判定: 存在之日期'YYYY-MM-DD', 通過文字判定; 給了timeZone者其00:00依之換算亦須通過換算判定. 時區無法換算(無效時區)時不做換算判定, 由各入口之時區檢測報錯.
//1970-01-02起者於任何UTC偏移(絕對值小於24小時)皆不早於下限, 免換算(dayjs之tz解析會讀取現在時刻, 一般之dayStart不多讀); 故會換算者只有'1970-01-01', 且只看正負, 與主機時區無關, 不改經timeZone.mjs(規則帳本W41)
let isDayStart = (v, timeZone) => {
    if (!isday(v) || !isTimeText(v)) {
        return false
    }
    if (timeZone === undefined || v >= '1970-01-02') {
        return true
    }
    let ms = 0
    try {
        ms = ot.tz(`${v}T00:00:00`, timeZone).valueOf()
    }
    catch (err) {
        return true
    }
    return isTimeMs(ms)
}


//reDayjsParse, dayjs解析時間字串之正規式(同dayjs之REGEX_PARSE; 字串不以Z結尾且符合者, 各欄之值直接交給Date之建構子, 超出範圍者靜默進位)
let reDayjsParse = /^(\d{4})[-/]?(\d{1,2})?[-/]?(\d{0,2})[Tt\s]*(\d{1,2})?:?(\d{1,2})?:?(\d{1,2})?[.:]?(\d+)?$/

/**
 * 時間字串之各欄是否為存在之日期與時刻(內部使用；downloadData之timeStart、timeEnd用)：dayjs會把超出範圍之欄靜默進位(如'2024-02-30'成03-01、月'00'成前一年12月、時'24'成次日)，使請求之起訖與給定者不同，故於進位前先判。
 * 只判dayjs以正規式拆欄之寫法(月1~12、日1~當月天數、時0~23、分0~59、秒0~59)；以Z結尾者與不符正規式者(如'Nov 14 2023')由原生Date解析，不存在者為Invalid Date，由其後之換算判定(isTimeMs)拒絕，此處回傳true。
 *
 * @function isExistTime
 * @param {String} v - 時間字串
 * @returns {Boolean} 回傳各欄是否未超出範圍
 */
let isExistTime = (v) => {
    if (typeof v !== 'string' || /Z$/i.test(v)) {
        return true
    }
    let m = reDayjsParse.exec(v)
    if (m === null) {
        return true
    }
    let year = Number(m[1])
    let month = m[2] === undefined ? 1 : Number(m[2])
    let day = m[3] === undefined || m[3] === '' ? 1 : Number(m[3])
    let hour = m[4] === undefined ? 0 : Number(m[4])
    let minute = m[5] === undefined ? 0 : Number(m[5])
    let second = m[6] === undefined ? 0 : Number(m[6])
    if (month < 1 || month > 12) {
        return false
    }
    let daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate() //Date.UTC(y, m, 0)為第m月(1起算)之最後一日
    return day >= 1 && day <= daysInMonth && hour <= 23 && minute <= 59 && second <= 59
}


//TIME_SYNC_DEF, 同步間隔(毫秒)之預設
let TIME_SYNC_DEF = 60 * 1000

/**
 * 讀取定時同步任務之opt.timeSyncInterval(內部使用；syncData與syncFunding之單一判定)：須為1~2147483647之整數(超過者setInterval會改以1毫秒觸發)，數字或以wsemi之iseint認可之十進位數字字串('0x10'、'1000.0000000000000001'等寫法無效)，字串轉為數值；undefined與null視為未給(用預設60000)，給了而無效改用預設、不拋錯(opt.debug為true時警告，不含傳入之值)。每次呼叫只讀一次。
 *
 * @function readTimeSyncInterval
 * @param {Function} rd - wsemi之getOptReader所回傳之讀取函數(其tag為'w-dwdata-binance <函數名>'，見getReader)
 * @returns {Number} 回傳毫秒數
 */
let readTimeSyncInterval = (rd) => {
    return rd.int('timeSyncInterval', TIME_SYNC_DEF, { use: 'timer', min: 1 }, 'an integer from 1 to 2147483647')
}


export { getReader, getNetReader, isTimeText, isExistTime, isTimeMs, isDayStart, readTimeSyncInterval }
export default getReader
