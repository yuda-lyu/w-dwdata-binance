import get from 'lodash-es/get.js'
import map from 'lodash-es/map.js'
import size from 'lodash-es/size.js'
import split from 'lodash-es/split.js'
import trim from 'lodash-es/trim.js'
import sep from 'wsemi/src/sep.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import istime from 'wsemi/src/istime.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { checkZoneName } from './intervals.mjs'
import { time2ms } from './timeZone.mjs'


//reBlankCol, 某列有空欄(首欄、中間或末欄; 換行可為CRLF)
let reBlankCol = /(^|,)[ \t]*,|,[ \t\r]*$/m


/**
 * 判斷分段檔內容是否完整，供saveData決定是否重抓。
 * 完整須同時滿足：有內容、任一列皆無空欄、末列可解析(至少11欄，開始與結束時間為存在之日期時刻'YYYY-MM-DDTHH:mm:ss')、筆數等於分段應有筆數、檔案修改時間不早於末列名目收棒時刻加寬限。
 * 末列名目收棒時刻為末列開始時間加每筆時長，不採用檔內結束時間欄，因幣安於停機時段之歷史K線結束時間本即早於名目收棒。
 * 時區有日光節約時間而末列開始時間落在秋季重複之時段者取較晚者(不提早判為已收棒)。
 * 檔案修改時間由saveData設為送出請求前之時刻，作為資料擷取時刻之保守下界；幣安於名目收棒後仍可能短暫回傳非定稿值，故須再加寬限。
 *
 * @function checkDataComplete
 * @param {String} c - 分段檔內容(CSV字串)
 * @param {Object} [opt={}] - 設定參數(一般物件；undefined與null視為未給，其餘拒絕'invalid opt: must be a readable object')
 * @param {Integer} opt.dataNum - 分段應有筆數(正整數，接受數字字串)；決定判定基準，未給或無效即拋'invalid opt.dataNum: must be a positive integer'(不帶輸入值)
 * @param {Integer} opt.dataSec - 每筆時長(秒；正整數，接受數字字串)；決定判定基準，未給或無效即拋'invalid opt.dataSec: must be a positive integer'(不帶輸入值)
 * @param {Number} opt.mtimeMs - 檔案修改時間(毫秒；有限數)，未給或無效時無法確認是否已收棒而回傳不完整('noMtime')
 * @param {Integer} [opt.timeGrace=60000] - 名目收棒後之寬限毫秒數(0至2147483647之整數，接受數字字串)；給了而無效(負數、小數、Infinity、NaN、'0x10'、超過上限)改用預設，不拋(Infinity會使分段永遠被判為未收棒而每次重抓，故不接受)
 * @param {String} [opt.timeZone='Asia/Taipei'] - 解析檔內時間字串所用之時區(IANA 時區名)；決定資料口徑，給了而非非空字串、或執行環境之Intl不支援即拋'invalid opt.timeZone: must be a non-empty string'或'invalid opt.timeZone: must be an IANA time zone name on this runtime, e.g. ...'
 * @returns {Object} 回傳物件 { complete, reason }，complete為是否完整，reason為不完整原因：'empty'(無內容)、'invalidRow'(有空欄之列，或末列殘缺)、'count'(筆數不符)、'noMtime'(未給檔案修改時間)、'beforeClose'(擷取時刻未晚於名目收棒加寬限)，完整時為''
 * @example
 *
 * import checkDataComplete from './src/checkDataComplete.mjs'
 *
 * let c = [
 *     '2026-09-30T16:00:00, 1, 2, 0.5, 1.5, 10, 2026-09-30T19:59:59, 15, 3, 5, 7',
 *     '2026-09-30T20:00:00, 1.5, 3, 1, 2, 12, 2026-09-30T21:30:00, 20, 4, 6, 9',
 * ].join('\n')
 *
 * //末列開始時間2026-09-30T20:00:00(台北)加4小時, 名目收棒為2026-10-01T00:00:00(台北)
 * let tClose = new Date('2026-10-01T00:00:00+08:00').getTime()
 *
 * console.log(checkDataComplete(c, { dataNum: 2, dataSec: 14400, mtimeMs: tClose - 1000 }))
 * // => { complete: false, reason: 'beforeClose' }
 *
 * console.log(checkDataComplete(c, { dataNum: 2, dataSec: 14400, mtimeMs: tClose + 60000 }))
 * // => { complete: true, reason: '' }
 *
 * console.log(checkDataComplete(c, { dataNum: 48, dataSec: 14400, mtimeMs: tClose + 60000 }))
 * // => { complete: false, reason: 'count' }
 *
 */
let checkDataComplete = (c, opt = {}) => {

    //rd, opt本身給了而非一般物件(陣列、函數等)或不可讀者, 其後之嚴格鍵即拋'invalid opt: must be a readable object'
    let rd = getOptReader('w-dwdata-binance checkDataComplete', opt)

    //dataNum, dataSec, 必給之判定基準(分段應有之筆數與每筆時長, 決定資料口徑), 未給或無效即拋(不帶輸入值)
    let dataNum = rd.strictInt('dataNum', null, { min: 1 }, 'a positive integer')
    if (dataNum === null) {
        throw new Error('invalid opt.dataNum: must be a positive integer')
    }
    let dataSec = rd.strictInt('dataSec', null, { min: 1 }, 'a positive integer')
    if (dataSec === null) {
        throw new Error('invalid opt.dataSec: must be a positive integer')
    }

    //mtimeMs, 檔案修改時間(毫秒); 未給或無效視為無法確認是否已收棒(回傳'noMtime', 判為不完整而重抓, 偏安全之一側)
    let mtimeMs = rd.num('mtimeMs', null, {}, 'a finite number')

    //timeGrace, 名目收棒後之寬限毫秒數; 給了而無效(含Infinity、負數、超出計時器上限)改用預設, 免得永遠判為未收棒而每次重抓
    let timeGrace = rd.int('timeGrace', 60 * 1000, { use: 'timer' }, 'an integer from 0 to 2147483647')

    //timeZone, 解析檔內時間字串所用之時區(決定資料口徑), 給了而非非空字串、或執行環境不支援即拋(訊息同saveData, 先於任何判定)
    let timeZone = rd.strict('timeZone', 'Asia/Taipei', isestr, 'a non-empty string')
    checkZoneName(timeZone)

    //s, 各列
    let s = sep(c, '\n')

    //n
    let n = size(s)

    //check, 無內容
    if (n === 0) {
        return {
            complete: false,
            reason: 'empty',
        }
    }

    //check, 任一列有空欄(下載時不收此類列, 只見於舊版存下之欄數不足之列, 或檔案被外部改動)
    if (reBlankCol.test(c)) {
        return {
            complete: false,
            reason: 'invalidRow',
        }
    }

    //cols, 末列各欄, 以split切割保留空欄位置, 不用sep以免空欄被剔除造成欄位位移
    let cols = map(split(get(s, n - 1), ','), trim)

    //timeStart, timeEnd
    let timeStart = get(cols, 0, '')
    let timeEnd = get(cols, 6, '')

    //check, 末列殘缺, 例如寫檔中斷
    if (size(cols) < 11 || !istime(timeStart) || !istime(timeEnd)) {
        return {
            complete: false,
            reason: 'invalidRow',
        }
    }

    //check, 筆數
    if (n !== dataNum) {
        return {
            complete: false,
            reason: 'count',
        }
    }

    //check, 無檔案修改時間則無法確認是否已收棒
    if (mtimeMs === null) {
        return {
            complete: false,
            reason: 'noMtime',
        }
    }

    //tClose, 末列名目收棒時刻(出現兩次之時刻取較晚者, 不提早判為已收棒)
    let tClose = time2ms(timeStart, timeZone, 'later') + dataSec * 1000

    //check, 擷取時刻須不早於名目收棒加寬限
    if (mtimeMs < tClose + timeGrace) {
        return {
            complete: false,
            reason: 'beforeClose',
        }
    }

    return {
        complete: true,
        reason: '',
    }
}


export default checkDataComplete
