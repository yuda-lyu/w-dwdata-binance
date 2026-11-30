import get from 'lodash-es/get.js'
import isPlainObject from 'lodash-es/isPlainObject.js'
import iseint from 'wsemi/src/iseint.mjs'


//MSG_PROXY, opt.proxy給了時之固定訊息(不帶傳入之值)
let MSG_PROXY = 'invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY'

//checkOpt, opt本身(K線與資金費率之各函數共用): undefined與null視為未給, 其餘須為一般物件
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

//checkNetOpt, 會送出請求之函數(downloadData、saveData、syncData、downloadFunding、saveFunding、syncFunding)之opt: 先checkOpt, 再拒絕已移除之opt.proxy。
//opt.proxy未給(undefined或null)照常; 給了(任何值, 含讀取拋錯)即拋: HTTP以執行環境之fetch送出, 代理為行程層級之設定(NODE_USE_ENV_PROXY=1或--use-env-proxy, 搭配HTTPS_PROXY、HTTP_PROXY), 忽略本鍵會使使用端誤以為已經由代理
let checkNetOpt = (opt) => {
    opt = checkOpt(opt)
    let b = false
    try {
        let v = opt.proxy
        b = v === undefined || v === null
    }
    catch (err) {
        b = false //讀取拋錯
    }
    if (!b) {
        throw new Error(MSG_PROXY)
    }
    return opt
}


//readIntOpt回傳之種類: 'unset'(undefined或null, 視為未給)、'invalid'(給了而無效)、'ok'(有效, value為轉換後之數值)
/**
 * 讀取opt之整數類選項(內部使用)：undefined與null視為未給；給了者以wsemi之iseint判定(數字或數字字串，非整數、Infinity、'0x10'、超出安全整數、超出spec範圍者無效)，有效者轉為數值後回傳(其後一律使用轉換值，數字字串'3'即3)。每個鍵只讀一次。
 *
 * @function readIntOpt
 * @param {Object} opt - 設定參數
 * @param {String} key - 鍵名
 * @param {Object} spec - iseint之範圍設定，例如 { use: 'count', min: 1 }
 * @returns {Object} 回傳物件 { state, value }，state為'unset'、'invalid'或'ok'，value僅於'ok'時有意義
 */
let readIntOpt = (opt, key, spec) => {
    let v = get(opt, key)
    if (v === undefined || v === null) {
        return { state: 'unset', value: undefined }
    }
    if (!iseint(v, spec)) {
        return { state: 'invalid', value: undefined }
    }
    let n = typeof v === 'string' ? Number(v.trim()) : v
    return { state: 'ok', value: n === 0 ? 0 : n } //-0以0計
}


//TIME_SYNC_DEF, 同步間隔(毫秒)之預設
let TIME_SYNC_DEF = 60 * 1000

/**
 * 讀取定時同步任務之opt.timeSyncInterval(內部使用；syncData與syncFunding之單一判定)：須為1~2147483647之整數(超過者setInterval會改以1毫秒觸發)，數字或以wsemi之iseint認可之十進位數字字串('0x10'、'1000.0000000000000001'等寫法無效)，字串轉為數值；undefined與null視為未給(用預設60000)，給了而無效改用預設、不拋錯(opt.debug為true時警告，不含傳入之值)。每次呼叫只讀一次。
 *
 * @function readTimeSyncInterval
 * @param {Function} rd - wsemi之getOptReader所回傳之讀取函數(其tag為'w-dwdata-binance <函數名>')
 * @returns {Number} 回傳毫秒數
 */
let readTimeSyncInterval = (rd) => {
    let check = (v) => iseint(v, { use: 'timer', min: 1 })
    let v = rd('timeSyncInterval', undefined, check, 'an integer from 1 to 2147483647', `${TIME_SYNC_DEF}`)
    return v === undefined ? TIME_SYNC_DEF : Number(v) //未給或無效時rd回傳預設(undefined); 數字字串依iseint之取值方式轉數值
}


export { checkOpt, checkNetOpt, readIntOpt, readTimeSyncInterval }
export default readIntOpt
