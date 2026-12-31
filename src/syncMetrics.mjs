import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import saveMetrics from './saveMetrics.mjs'
import { METRICS_OPTS } from './downloadMetrics.mjs'
import { checkEndpoint, readTimeZone, readDayStart, readRunOpts } from './fundingCommon.mjs'
import { checkPathName, readFdData } from './checkPaths.mjs'
import { getNetReader } from './opts.mjs'
import { ms2time } from './timeZone.mjs'


/**
 * 建立一個定時同步metrics之任務，定期呼叫 saveMetrics(自已存之末筆續抓)。可啟動與停止。
 * 建立時即檢查name、type、endpoint、symbol、opt、dayStart、timeZone、fdData，無效即拋(未啟動計時器)；執行參數(timeRequestGap、retryTimes、timeRetry、timeRetryMax、timeRequest、useShowLog、timeSyncInterval)給了而無效改用預設，透傳給saveMetrics者為轉換後之數值。前一輪未結束時略過該次觸發。同一行程內多個同步任務之請求排隊逐一送出(見downloadMetrics之頻率)。
 * 交易所每UTC日發布前一日之日檔一次，同步間隔不必短(每輪至少重新請求已存末筆所在之日)。
 *
 * @function syncMetrics
 * @param {String} name - 資料名稱分類，例如幣種(如 BTC)；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} type - 資料類型分類，例如 'metrics'；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} endpoint - 完整之 http:// 或 https:// 網址(不含空白與控制字元，不代為去除)：日檔所在之資料夾，例如 'https://data.binance.vision/data/futures/um/daily/metrics'
 * @param {String} symbol - 交易對(如 'BTCUSDT')
 * @param {Object} [opt={}] - 可選設定參數(一般物件；undefined與null視為未給)
 * @param {*} [opt.proxy] - 已移除：給了(undefined與null以外之任何值)即拋錯(未啟動計時器)，見downloadData
 * @param {String} [opt.dayStart='2020-01-01'] - 首次抓取之起始日(依timeZone之00:00，不早於1970-01-01T00:00:00Z)，透傳給saveMetrics；給了而無效即拋
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時區，透傳給saveMetrics；給了而無效即拋
 * @param {String} [opt.fdData='./data'] - 儲存的根資料夾路徑(拒絕條件見saveData之〈根資料夾〉)；決定寫入目標，undefined與null視為未給(用預設)
 * @param {Integer} [opt.timeSyncInterval=60000] - 同步間隔(毫秒，正整數，上限2147483647)，預設1分鐘(判定同syncData)
 * @param {Integer} [opt.timeRequestGap=100] - 相鄰兩次請求至少相隔之毫秒數，透傳給saveMetrics
 * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數，透傳給saveMetrics
 * @param {Integer} [opt.timeRetry=1000] - 重試之間隔基數(毫秒)，透傳給saveMetrics
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限(毫秒)，透傳給saveMetrics
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時(毫秒)，透傳給saveMetrics
 * @param {Boolean} [opt.useShowLog=false] - 是否顯示同步執行與完成的log
 * @param {Boolean} [opt.debug=false] - 執行參數因無效而改用預設時是否輸出警告
 * @param {Function} [opt.funLog] - 警告之出口(未給用console.warn)
 * @returns {Object} 返回一個控制物件 { run, stop }
 */
let syncMetrics = (name, type, endpoint, symbol, opt = {}) => {

    //check
    checkPathName(name, 'name')
    checkPathName(type, 'type')
    checkEndpoint(endpoint)
    checkPathName(symbol, 'symbol')
    let rd = getNetReader('syncMetrics', opt)

    //決定資料口徑與寫入目標之選項, 建立時即檢查(無效即拋, 先於啟動任何計時器)
    let dayStart = readDayStart(rd)
    let timeZone = readTimeZone(rd, dayStart)
    let fdData = readFdData(rd)

    //執行參數(給了而無效改用預設), 透傳轉換後之數值
    let { fo, fu, useShowLog, timeSyncInterval } = readRunOpts('syncMetrics', rd, METRICS_OPTS)

    let t = null
    let b = false
    let core = () => {
        if (b) {
            return
        }
        b = true
        if (useShowLog) {
            console.log('syncMetrics run...', ms2time(Date.now(), timeZone))
        }
        saveMetrics(name, type, endpoint, symbol, {
            dayStart,
            timeZone,
            fdData,
            useShowLog,
            timeRequestGap: fu.timeRequestGap,
            retryTimes: fo.retryTimes,
            timeRetry: fo.timeRetry,
            timeRetryMax: fo.timeRetryMax,
            timeRequest: fo.timeRequest,
        })
            .catch((err) => {
                console.log(`can not sync metrics-data for symbol[${symbol}] ${getDiagBriefErr(err, { format: 'text', nested: ['cause'] })}`)
            })
            .finally(() => {
                b = false
                if (useShowLog) {
                    console.log('syncMetrics finish')
                }
            })
    }

    //run, 已啟動時不重複建立計時器(重複呼叫令前一個計時器失去引用而stop停不掉)
    let run = () => {
        if (t !== null) {
            return
        }
        core()
        t = setInterval(() => {
            core()
        }, timeSyncInterval)
    }

    //stop, 停止後可再次run
    let stop = () => {
        clearInterval(t)
        t = null
    }

    return {
        run,
        stop,
    }
}


export default syncMetrics
