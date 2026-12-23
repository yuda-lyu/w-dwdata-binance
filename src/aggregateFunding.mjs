import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import get from 'lodash-es/get.js'
import map from 'lodash-es/map.js'
import iseint from 'wsemi/src/iseint.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import { ANCHOR_SEC, getIntervalPlan } from './intervals.mjs'
import { decSum } from './aggregateData.mjs'
import { reDec, readTimeZone, readDayStart } from './fundingCommon.mjs'
import { getReader } from './opts.mjs'


ot.extend(utc)
ot.extend(timezone)


let mod = (x, m) => ((x % m) + m) % m


/**
 * 依週期鍵與opt(timeZone、aggregateFrom、dayStart)取各根之界線(內部使用；aggregateFunding與aggregateMetrics共用之單一判定)：界線與同一組 interval、opt 之 saveData 之K線相同(見getIntervalPlan)——直接下載者以交易所之UTC格線(1week開於週一UTC 00:00)，合併者以timeZone(固定偏移)之界線，相位同aggregateData。
 * 讀取順序：dayStart、timeZone、aggregateFrom(皆決定資料口徑，給了而無效即拋)，再以getIntervalPlan檢查週期鍵與取得方式。
 *
 * @function readBarGrid
 * @param {Function} rd - 呼叫端於入口以getReader取得之讀取函數
 * @param {String} interval - 週期鍵
 * @returns {Object} 回傳物件 { timeZone, step, phase, originOf }，step為每根毫秒數，phase為相位毫秒，originOf(ms)為時刻ms所屬之根之開始毫秒
 */
let readBarGrid = (rd, interval) => {
    let dayStart = readDayStart(rd)
    let timeZone = readTimeZone(rd, dayStart)
    let aggregateFrom = rd.strict('aggregateFrom', undefined, () => true, 'one of auto, none or an interval key') //值之判定由getIntervalPlan(訊息列出全部週期鍵); 此處只讀一次, 讀取拋錯即拋

    //plan, 各根之界線(週期鍵、aggregateFrom無效即拋; 合併者之時區須為固定偏移)
    let plan = getIntervalPlan(interval, { aggregateFrom, timeZone, dayStart })

    //step, phase, 各根之起點為 phase 加 step 之整數倍(直接下載: UTC格線加錨點; 合併: 時區之界線, 同aggregateData)
    let step = plan.dataSec * 1000
    let phase = get(ANCHOR_SEC, interval, 0) * 1000 - (plan.mode === 'aggregate' ? plan.utcOffset * 60 * 1000 : 0)

    return {
        timeZone,
        step,
        phase,
        originOf: (ms) => ms - mod(ms - phase, step),
    }
}


//snapRecords, 檢測各筆並取出轉換後之值(每欄只讀一次): 各筆須為一般物件(wsemi isPlainObj: 原型為Object.prototype或null; 陣列、類別實例、Map、Date、已撤銷之Proxy皆非), timeMs為毫秒時間戳之整數(數字或數字字串; 範圍同wsemi iseint之'timestamp', 即-62167219200000至253402300799999, 微秒等過大之值拒收), rateText為十進位數字字串
let snapRecords = (records) => {
    if (!Array.isArray(records)) {
        throw new Error('invalid records: must be an array')
    }
    let rs = []
    for (let i = 0; i < records.length; i++) {
        let v = records[i]
        if (!isPlainObj(v)) {
            throw new Error(`invalid records[${i}]: must be an object`)
        }
        let timeMs
        let rateText
        try {
            timeMs = v.timeMs
            rateText = v.rateText
        }
        catch (err) {
            throw new Error(`invalid records[${i}]: must be a readable object`)
        }
        if (!iseint(timeMs, { use: 'timestamp' })) {
            throw new Error(`invalid records[${i}].timeMs: must be an integer millisecond timestamp from -62167219200000 to 253402300799999`)
        }
        if (!isestr(rateText) || !reDec.test(rateText)) {
            throw new Error(`invalid records[${i}].rateText: must be a decimal string`)
        }
        rs.push({ timeMs: Number(timeMs), rateText })
    }
    return rs
}


/**
 * 依週期彙整資金費率：某根之資金費率 = 結算時刻落在該根[開始, 結束)內之各筆之和與筆數(含特別資金費率；只要一般者請先依rateType篩選)，各根之界線與同一組 interval、opt 之 saveData 之K線相同(見getIntervalPlan)：直接下載者以交易所之UTC格線起訖(1week開於週一UTC 00:00)，合併者以opt.timeZone(固定偏移)之界線起訖。
 * 只輸出有結算之根(無結算之根之和為0、筆數為0，不列出)；和為十進位精確加總(以各筆之rateText，不經浮點)。
 *
 * @function aggregateFunding
 * @param {Array} records - 資金費率之各筆(downloadFunding或readFunding之回傳；順序不拘)，各筆須為一般物件(原型為Object.prototype或null)且含 timeMs(毫秒時間戳之整數，範圍-62167219200000至253402300799999，數字字串亦可)與 rateText(十進位數字字串)
 * @param {String} interval - 週期鍵(見getIntervals)
 * @param {Object} [opt={}] - 設定參數(一般物件；undefined與null視為未給)，同saveData之 timeZone、aggregateFrom、dayStart(決定各根之界線)；皆決定資料口徑，給了而無效即拋
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時區(各根之時間字串；合併者之界線)
 * @param {String} [opt.aggregateFrom='auto'] - 取得方式(見getIntervalPlan)
 * @param {String} [opt.dayStart='2020-01-01'] - 抓取起始日(其00:00依timeZone不早於1970-01-01T00:00:00Z；供檢查期間內之偏移)
 * @returns {Array} 回傳各根之陣列(依時刻遞增) [{ time, timeMs, sum, sumText, count }]，time為該根之開始時間字串(依timeZone，同K線分段檔之第一欄)，timeMs為開始毫秒，sum為和之數值，sumText為和之十進位字串(小數位數取各筆之最大者)，count為筆數；opt、週期鍵、aggregateFrom、timeZone、dayStart、records無效時拋錯，訊息依'invalid <名稱>: must <規則>'且不帶輸入值
 * @example
 *
 * import aggregateFunding from './src/aggregateFunding.mjs'
 *
 * let rs = readFunding('./data', 'BTC', 'funding', { timeZone: 'UTC' }) //BTCUSDT 之資金費率(2020-01-01 UTC 之3筆為 -0.00012359、-0.00012383、-0.00009664)
 * let bars = aggregateFunding(rs, '1day', { timeZone: 'UTC' })
 * // => [{ time: '2020-01-01T00:00:00', timeMs: 1577836800000, sum: -0.00034406, sumText: '-0.00034406', count: 3 }, ...]
 *
 */
let aggregateFunding = (records, interval, opt = {}) => {

    //check, opt本身與決定各根界線之選項(給了而無效即拋), 各根之界線(見readBarGrid)
    let rd = getReader('aggregateFunding', opt)
    let { timeZone, originOf } = readBarGrid(rd, interval)

    //rs
    let rs = snapRecords(records)

    //bars
    let bars = new Map()
    for (let v of rs) {
        let o = originOf(v.timeMs)
        if (!bars.has(o)) {
            bars.set(o, [])
        }
        bars.get(o).push(v.rateText)
    }
    let os = [...bars.keys()].sort((a, b) => a - b)
    return map(os, (o) => {
        let sumText = decSum(bars.get(o))
        return {
            time: ot.tz(o, timeZone).format('YYYY-MM-DDTHH:mm:ss'),
            timeMs: o,
            sum: Number(sumText),
            sumText,
            count: bars.get(o).length,
        }
    })
}


export { readBarGrid }
export default aggregateFunding
