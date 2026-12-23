import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import isestr from 'wsemi/src/isestr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import saveData from './saveData.mjs'
import { getIntervalPlan, readDayStart, readTimeZone } from './intervals.mjs'
import { readFetchOpts } from './requestKlines.mjs'
import { readGapOpts } from './gaps.mjs'
import { checkPathName, readFdData } from './checkPaths.mjs'
import { getNetReader, readTimeSyncInterval } from './opts.mjs'


ot.extend(utc)
ot.extend(timezone)


/**
 * 建立一個定時同步資料的任務，定期呼叫 saveData 以抓取與儲存幣種 K 線資料。
 * 可啟動與停止，適合作為長時間後台資料同步機制。
 * 每輪呼叫 saveData 時以同步間隔之80%作為處理舊分段之時間上限(saveData之opt.timeBudget)，最新分段每輪必抓，長時間回補期間最新分段仍能持續更新。
 * 建立時即檢查name、type(儲存路徑之一段，規則見saveData)、opt本身(須為一般物件)、已移除之opt.proxy，以及決定寫入目標或資料口徑之opt.fdData、dayStart、timeZone、interval、aggregateFrom(給了而無效)，無效即拋(未啟動計時器)。
 * run重複呼叫(已在運行中)時忽略第二次(不會多起一組計時器)，stop停止全部並可再run。
 *
 * @function syncData
 * @param {string} name - 資料名稱分類，例如幣種（如 BTC）；儲存路徑之一段(單一資料夾名，規則見saveData)
 * @param {string} type - 資料類型分類，例如 'spot', 'future' 等；儲存路徑之一段(單一資料夾名，規則見saveData)
 * @param {string} endpoint - 資料來源 API 的網址（如 Binance K 線 API）
 * @param {string} symbol - 幣種交易對（如 'BTCUSDT'）
 * @param {Object} [opt={}] - 可選設定參數(一般物件；undefined與null視為未給，其餘拋錯)
 * @param {String} [opt.dayStart='2020-01-01'] - 抓取起始時間（ISO 格式；存在之日期 YYYY-MM-DD，且其 00:00 依 timeZone 不早於 1970-01-01T00:00:00Z）；決定資料起點，undefined與null視為未給(用預設)，給了而無效即拋(不改用預設，見saveData)
 * @param {string} [opt.interval='1m'] - K 線週期鍵（如 '1m', '5m', '1hr', '4hr', '1day'），透傳給 saveData，全部週期鍵與取得方式(直接下載或依時區合併)見 saveData；給了而非非空字串或無效即拋
 * @param {string} [opt.aggregateFrom='auto'] - 取得方式('auto'、'none'或基底週期鍵)，透傳給 saveData，見 saveData；週期鍵、取得方式與時區於建立時即以 getIntervalPlan 檢查，無效即拋(未啟動計時器)
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時間字串與 epoch 互轉所用的固定時區（IANA 時區名，如 'UTC'、'Asia/Taipei'），與下載機器本地時區脫鉤，確保跨機器產出的時間標籤一致，並透傳給 saveData；決定資料口徑，給了而無效即拋；須合併者須為無夏令時間之固定偏移時區，直接下載者於夏令時間切換日之分段會重複或缺漏；變更timeZone或dayStart時直接下載者須改用新的fdData或刪除既有檔案(合併者之資料夾名含偏移與dayStart，不共用)，詳見 saveData
 * @param {string} [opt.fdData='./data'] - 資料儲存的根資料夾；決定寫入目標，undefined與null視為未給(用預設)，給了而無效(非字串、空字串、全為空白、含NUL、讀取拋錯)即拋錯(同saveFunding)
 * @param {*} [opt.proxy] - 已移除：給了(undefined與null以外之任何值)即拋錯'invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY'(未啟動計時器)；代理為行程層級之設定，見downloadData
 * @param {boolean} [opt.useConvertToCsv] - 已停用：一律以 CSV 格式儲存（舊版給予false時會導致不儲存任何檔案）
 * @param {number} [opt.timeGrace=60000] - 名目收棒後之寬限毫秒數(0至2147483647之整數)，透傳給 saveData，擷取時刻須不早於末根名目收棒加此值才視為定稿；執行參數，給了而無效(含Infinity)改用預設，不拋
 * @param {number} [opt.timeSyncInterval=60000] - 同步間隔時間（毫秒，正整數，上限2147483647；數字字串須為十進位且轉換後無精度遺失，'0x10'、'1000.0000000000000001'等寫法無效），預設 1 分鐘；超過上限(計時器會改以1毫秒觸發)與其他無效值改用預設(判定同syncFunding)
 * @param {boolean} [opt.useShowLog=false] - 是否顯示同步執行與完成的 log
 * @param {Boolean} [opt.debug=false] - timeSyncInterval因無效而改用預設時是否輸出警告(不含傳入之值)
 * @param {Function} [opt.funLog] - 警告之出口(未給用console.warn)
 * @param {number} [opt.retryTimes=3] - 請求失敗後之重試次數，透傳給 saveData
 * @param {number} [opt.timeRetry=1000] - 重試之間隔基數(毫秒)，透傳給 saveData
 * @param {number} [opt.timeRetryMax=60000] - 每次等待之上限(毫秒)，透傳給 saveData
 * @param {number} [opt.timeRequest=30000] - 單一請求之逾時(毫秒)，透傳給 saveData
 * @param {number} [opt.netFailTimes=3] - 連續此數之分段皆為連線層失敗時停止該輪之後續請求，透傳給 saveData
 * @param {number} [opt.noDataTimes=3] - 標註缺根所需之有效觀察次數，透傳給 saveData(每輪為一次執行)
 * @param {number} [opt.timeNoData=604800000] - 標註缺根所需之首末有效觀察相隔(毫秒)，透傳給 saveData
 * 上列新選項於建立時即檢測：noDataTimes與timeNoData決定何時永久標註為缺根(錯值會使資料靜默缺漏)，給了而無效即拋(未啟動計時器)，訊息依'invalid opt.<名稱>: must be <種類>'；retryTimes、timeRetry、timeRetryMax、timeRequest、netFailTimes為執行參數，給了而無效改用預設(不拋)；整數類接受數字字串並轉為數值(如'3'即3)，透傳給saveData者為轉換後之數值。useResetGaps不透傳(每輪皆重置會令紀錄無法累計，請改對saveData單次呼叫給之)
 * @returns {Object} 返回一個控制物件，包含：
 * @returns {Function} return.run 啟動同步任務(已在運行中時忽略，不會多起一組計時器)
 * @returns {Function} return.stop 停止同步任務(停止全部計時器，停止後可再run)
 */
let syncData = (name, type, endpoint, symbol, opt = {}) => {

    //check, name與type為儲存路徑之一段, 無效即拋(先於啟動任何計時器)
    checkPathName(name, 'name')
    checkPathName(type, 'type')

    //check
    if (!isestr(endpoint)) {
        throw new Error('invalid endpoint')
    }

    //check
    if (!isestr(symbol)) {
        throw new Error('invalid symbol')
    }

    //rd, opt本身與已移除之opt.proxy(無效即拋, 先於啟動任何計時器); 其後之鍵皆經rd讀取(每鍵只讀一次, 檢查之值即其後使用之值)
    let rd = getNetReader('syncData', opt)

    //fdData, 儲存之根資料夾(含NUL即拋)
    let fdData = readFdData(rd)

    //dayStart, timeZone, aggregateFrom, interval, 皆決定資料口徑, 給了而無效即拋(先於啟動任何計時器)
    let dayStart = readDayStart(rd)
    let timeZone = readTimeZone(rd, dayStart)
    let aggregateFrom = rd.strict('aggregateFrom', undefined, () => true, 'one of auto, none or an interval key') //值之判定由getIntervalPlan(訊息列出全部週期鍵)
    let interval = rd.strict('interval', '1m', isestr, 'a non-empty string') //週期鍵之判定由getIntervalPlan(訊息列出全部週期鍵)

    //ott
    let ott = (input) => {
        if (input === undefined || input === null) {
            return ot().tz(timeZone)
        }
        return ot.tz(input, timeZone)
    }

    //check, 建立時即檢查週期鍵、取得方式與時區(無效即拋, 先於啟動任何計時器), 免得每輪皆於saveData失敗而只印錯誤
    getIntervalPlan(interval, { aggregateFrom, timeZone, dayStart })

    //fo, go, 重試、逾時與標註缺根之選項, 建立時即檢測(noDataTimes與timeNoData給了而無效即拋, 其餘無效改用預設)後透傳給saveData; useResetGaps不透傳(每輪皆重置會令紀錄無法累計)
    let go = readGapOpts(rd)
    let fo = readFetchOpts(rd)

    //timeGrace, 名目收棒後之寬限(毫秒); 給了而無效(含Infinity: 會使每段永遠被判為未收棒而每次重抓)改用預設
    let timeGrace = rd.int('timeGrace', 60 * 1000, { use: 'timer' }, 'an integer from 0 to 2147483647')

    //timeSyncInterval, 判定同syncFunding(readTimeSyncInterval): 超過計時器上限者setInterval會改以1毫秒觸發, 與非十進位整數之寫法及其他無效值皆改用預設(opt.debug時警告)
    let timeSyncInterval = readTimeSyncInterval(rd)

    //timeBudget, 每輪處理舊分段之時間上限, 取同步間隔之80%, 令單輪於下次觸發前結束而不被重入旗標略過
    let timeBudget = Math.floor(timeSyncInterval * 0.8)

    //useShowLog
    let useShowLog = rd('useShowLog', false, isbol, 'a boolean', 'false')

    let t = null
    let b = false
    let core = () => {
        if (b) {
            return
        }
        b = true
        if (useShowLog) {
            console.log('syncData run...', ott().format('YYYY-MM-DDTHH:mm:ss'))
        }
        saveData(name, type, endpoint, symbol, interval, {
            dayStart,
            timeZone,
            timeGrace,
            timeBudget,
            fdData,
            useShowLog,
            aggregateFrom,
            retryTimes: fo.retryTimes,
            timeRetry: fo.timeRetry,
            timeRetryMax: fo.timeRetryMax,
            timeRequest: fo.timeRequest,
            netFailTimes: fo.netFailTimes,
            noDataTimes: go.noDataTimes,
            timeNoData: go.timeNoData,
        })
            .then((res) => {
                // console.log('res', res)
            })
            .catch((err) => {
                console.log('err', err)
            })
            .finally(() => {
                b = false
                if (useShowLog) {
                    console.log('syncData finish')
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


export default syncData
