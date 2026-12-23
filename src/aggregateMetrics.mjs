import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import map from 'lodash-es/map.js'
import iseint from 'wsemi/src/iseint.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import { readBarGrid } from './aggregateFunding.mjs'
import { METRICS_KEYS } from './downloadMetrics.mjs'
import { getReader } from './opts.mjs'


ot.extend(utc)
ot.extend(timezone)


//snapRecords, 檢測各筆並取出轉換後之值(每欄只讀一次): 各筆須為一般物件(wsemi isPlainObj), timeMs為毫秒時間戳之整數(數字或數字字串; 範圍同wsemi iseint之'timestamp', 即-62167219200000至253402300799999, 微秒等過大之值拒收)且各筆相異, 各數值欄為有限數或未給(undefined、null視為無值)
let snapRecords = (records) => {
    if (!Array.isArray(records)) {
        throw new Error('invalid records: must be an array')
    }
    let rs = []
    let seen = new Set()
    for (let i = 0; i < records.length; i++) {
        let v = records[i]
        if (!isPlainObj(v)) {
            throw new Error(`invalid records[${i}]: must be an object`)
        }
        let timeMs
        let vals
        try {
            timeMs = v.timeMs
            vals = METRICS_KEYS.map((k) => v[k])
        }
        catch (err) {
            throw new Error(`invalid records[${i}]: must be a readable object`)
        }
        if (!iseint(timeMs, { use: 'timestamp' })) {
            throw new Error(`invalid records[${i}].timeMs: must be an integer millisecond timestamp from -62167219200000 to 253402300799999`)
        }
        timeMs = Number(timeMs)
        if (seen.has(timeMs)) {
            throw new Error(`invalid records[${i}].timeMs: must be unique`)
        }
        seen.add(timeMs)
        for (let k = 0; k < METRICS_KEYS.length; k++) {
            let x = vals[k]
            if (x === undefined || x === null) {
                vals[k] = null
            }
            else if (typeof x !== 'number' || !Number.isFinite(x)) {
                throw new Error(`invalid records[${i}].${METRICS_KEYS[k]}: must be a finite number or null`)
            }
        }
        rs.push({ timeMs, vals })
    }
    return rs
}


/**
 * 依週期彙整metrics(各筆為5分鐘之快照)：某根之各欄 = create_time落在該根[開始, 結束)內、該欄有值之各筆中時刻最晚者之值(即該根結束前最近之快照；某欄於該根內皆無值者為null)，各根之界線與同一組 interval、opt 之 saveData 之K線相同(見readBarGrid、getIntervalPlan)：直接下載者以交易所之UTC格線起訖(1week開於週一UTC 00:00)，合併者以opt.timeZone(固定偏移)之界線起訖。
 * create_time為快照之時刻(主動買賣量比為[create_time−5分, create_time)之區間)，落在根之結束時刻者屬下一根，故各根之值不含該根結束以後之資訊。只輸出至少有一筆之根。
 *
 * @function aggregateMetrics
 * @param {Array} records - metrics之各筆(downloadMetrics或readMetrics之回傳；順序不拘、timeMs不得重複)，各筆須為一般物件(原型為Object.prototype或null)且含 timeMs(安全整數之毫秒，數字字串亦可)；各數值欄(sumOpenInterest、sumOpenInterestValue、countToptraderLongShortRatio、sumToptraderLongShortRatio、countLongShortRatio、sumTakerLongShortVolRatio)為有限數，或undefined、null(無值)
 * @param {String} interval - 週期鍵(見getIntervals)
 * @param {Object} [opt={}] - 設定參數(一般物件；undefined與null視為未給)，同saveData之 timeZone、aggregateFrom、dayStart(決定各根之界線)；皆決定資料口徑，給了而無效即拋
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時區(各根之時間字串；合併者之界線)
 * @param {String} [opt.aggregateFrom='auto'] - 取得方式(見getIntervalPlan)
 * @param {String} [opt.dayStart='2020-01-01'] - 抓取起始日(其00:00依timeZone不早於1970-01-01T00:00:00Z；供檢查期間內之偏移)
 * @returns {Array} 回傳各根之陣列(依時刻遞增) [{ time, timeMs, count, timeLastMs, sumOpenInterest, sumOpenInterestValue, countToptraderLongShortRatio, sumToptraderLongShortRatio, countLongShortRatio, sumTakerLongShortVolRatio }]，time為該根之開始時間字串(依timeZone，同K線分段檔之第一欄)，timeMs為開始毫秒，count為該根內之筆數，timeLastMs為該根內最晚一筆之create_time毫秒；opt、週期鍵、aggregateFrom、timeZone、dayStart、records無效時拋錯，訊息依'invalid <名稱>: must <規則>'且不帶輸入值
 * @example
 *
 * import aggregateMetrics from './src/aggregateMetrics.mjs'
 *
 * let rs = readMetrics('./data', 'BTC', 'metrics', { timeZone: 'UTC' })
 * let bars = aggregateMetrics(rs, '1hr', { timeZone: 'UTC' })
 * // => [{ time: '2024-01-01T00:00:00', timeMs: 1704067200000, count: 12, timeLastMs: 1704070500000, sumOpenInterest: ..., ... }, ...]
 *
 */
let aggregateMetrics = (records, interval, opt = {}) => {

    //check, opt本身與決定各根界線之選項(給了而無效即拋), 各根之界線(見readBarGrid)
    let rd = getReader('aggregateMetrics', opt)
    let { timeZone, originOf } = readBarGrid(rd, interval)

    //rs
    let rs = snapRecords(records)

    //bars, 各根: 筆數、最晚一筆之時刻、各欄之最晚有值者
    let bars = new Map()
    for (let v of rs) {
        let o = originOf(v.timeMs)
        let b = bars.get(o)
        if (b === undefined) {
            b = { count: 0, timeLastMs: -Infinity, at: METRICS_KEYS.map(() => -Infinity), vals: METRICS_KEYS.map(() => null) }
            bars.set(o, b)
        }
        b.count++
        if (v.timeMs > b.timeLastMs) {
            b.timeLastMs = v.timeMs
        }
        for (let k = 0; k < METRICS_KEYS.length; k++) {
            if (v.vals[k] !== null && v.timeMs > b.at[k]) {
                b.at[k] = v.timeMs
                b.vals[k] = v.vals[k]
            }
        }
    }
    let os = [...bars.keys()].sort((a, b) => a - b)
    return map(os, (o) => {
        let b = bars.get(o)
        let r = {
            time: ot.tz(o, timeZone).format('YYYY-MM-DDTHH:mm:ss'),
            timeMs: o,
            count: b.count,
            timeLastMs: b.timeLastMs,
        }
        for (let k = 0; k < METRICS_KEYS.length; k++) {
            r[METRICS_KEYS[k]] = b.vals[k]
        }
        return r
    })
}


export default aggregateMetrics
