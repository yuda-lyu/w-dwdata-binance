import path from 'path'
import size from 'lodash-es/size.js'
import isestr from 'wsemi/src/isestr.mjs'
import { fetchFundingRows, getFundingHooks, logFundingFail } from './downloadFunding.mjs'
import { reDec, reRateType, fundingKey, checkStr, checkEndpoint, readTimeZone, readDayStart, readRunOpts } from './fundingCommon.mjs'
import { monthTagOf, monthBounds, parseMonthFile, listMonthTags, scanMonths, saveMonthRows, readMonthRows } from './monthStore.mjs'
import { getReader, getNetReader } from './opts.mjs'
import { ensureFolder } from './folders.mjs'
import { checkPathRoot, checkPathName, readFdData } from './checkPaths.mjs'
import { ms2time, time2ms } from './timeZone.mjs'


//FUNDING_FOLDER, 資金費率之資料夾名(位於<fdData>/<name>/<type>/之下): 不是週期鍵、亦非合併之資料夾名(皆以週期鍵起首), 故與K線之各資料夾不共用(W8), 即使type相同
let FUNDING_FOLDER = 'fundingRate'

//月檔之檔名、分月、列舉、續抓之掃描、併入與原子寫入見monthStore.mjs(與metrics共用之單一實作); 本檔只定資金費率之月檔格式與識別鍵(FUNDING_STORE)


/**
 * 交易所之一筆轉為月檔之一列(內部使用)：'時間字串, 毫秒, 費率, 標記價格, 費率種類'(以', '分隔，同K線分段檔)；費率與標記價格為交易所之原字串(不經浮點)，標記價格為空字串或未給、費率種類未給者為空欄。
 *
 * @function formatFundingLine
 * @param {Object} v - 交易所之一筆(已經isFundingRow檢查)
 * @param {String} timeZone - 時間字串之時區
 * @returns {String} 回傳一列
 */
let formatFundingLine = (v, timeZone) => {
    let mp = isestr(v.markPrice) ? v.markPrice : ''
    let rt = isestr(v.rateType) ? v.rateType : ''
    return [ms2time(v.fundingTime, timeZone), v.fundingTime, v.fundingRate, mp, rt].join(', ')
}


//FUNDING_STORE, 資金費率之月檔格式(見monthStore.mjs): 每列5欄'時間字串, 毫秒, 費率, 標記價格, 費率種類', 月檔上限8MiB(每1小時結算一次之一個月約744筆, 每筆約70位元組, 約52KB);
//識別鍵為時刻加費率種類(fundingKey; 同一時刻可有一般與特別之資金費率各一筆)
let FUNDING_STORE = {
    label: 'funding',
    cols: 5,
    limitBytes: 8 * 1024 * 1024,
    parseRow: (cs, timeMs) => {
        let [time, , rateText, markText, rateType] = cs
        if (!reDec.test(rateText) || !(markText === '' || reDec.test(markText)) || !reRateType.test(rateType)) {
            return null
        }
        return { time, timeMs, rateText, markText, rateType }
    },
    keyOf: (row) => fundingKey(row.timeMs, row.rateType),
    keyOfNew: (v) => fundingKey(v.fundingTime, v.rateType),
    msOfNew: (v) => v.fundingTime,
    formatLine: formatFundingLine,
    toRecord: (v) => {
        return {
            time: v.time,
            timeMs: v.timeMs,
            rate: Number(v.rateText),
            rateText: v.rateText,
            markPrice: v.markText === '' ? null : Number(v.markText),
            rateType: v.rateType === '' ? null : v.rateType,
        }
    },
}


/**
 * 讀取並檢查一個月檔(內部使用)。合格之條件：檔名為該月1日00:00之tag、不超過8MiB、至少一列；每列5欄(時間字串、毫秒、費率、標記價格、費率種類；可為CRLF換行，可有檔尾換行)，毫秒為整數、費率為十進位數字字串、標記價格為空或十進位數字字串、費率種類為空或英文字母；毫秒不遞減(同一毫秒之各列費率種類須相異)且皆在該月(依timeZone)之內；首末兩列之時間字串與其毫秒依timeZone相符(變更timeZone者不合格)。檢查之流程為monthStore.mjs之parseMonthFile(與metrics共用)。
 *
 * @function parseFundingFile
 * @param {String} fp - 月檔路徑
 * @param {String} tag - 月之tag(檔名去副檔名)
 * @param {String} timeZone - 時區
 * @returns {Object|null} 合格時回傳 { tag, lines, rows }，lines為各列(去CR)，rows為各列之 { time, timeMs, rateText, markText, rateType }；不合格或不存在時回傳null；讀不到(權限、占用等)時拋固定訊息(見parseMonthFile)
 */
let parseFundingFile = (fp, tag, timeZone) => parseMonthFile(fp, tag, timeZone, FUNDING_STORE)


/**
 * 下載並儲存永續合約之資金費率歷史，可自上次已存之末筆續抓(重跑不重複、不遺漏)。
 * 存於'<fdData>/<name>/<type>/fundingRate/'資料夾，每月(依opt.timeZone之該月1日00:00起)一個檔'YYYYMM01000000.csv'，每列為'時間字串, 毫秒, 費率, 標記價格, 費率種類'(費率與標記價格為交易所之原字串；標記價格為空者空欄)。資料夾名'fundingRate'不是週期鍵，故與K線之各資料夾不共用(即使type相同)。
 * 續抓：由新到舊找第一個合格之月檔(見parseFundingFile)，自其末筆之時刻(含，同一時刻之其餘費率種類不遺漏)請求至現在(無合格之月檔時自opt.dayStart之00:00起)；取得之各筆依所屬之月併入，寫入前重讀該月檔、只加既有者所無之筆(依時刻與費率種類)，以寫暫存檔再改名之方式覆寫；無新筆之月不寫(不改修改時間)。資料夾於送出請求前即建立，故交易所無任何資料時亦存在(內無月檔)。
 * 完整性(取代K線之筆數與缺根判定；結算之間隔不固定且時刻常晚於整點，無法得知應有之筆數)：各頁之各筆時刻不遞減且在請求之起訖內(否則為不合格之回應而重試)、首頁自已存之末筆時刻起(與已存者銜接)、下一頁自前一頁末筆時刻起(頁與頁之間不遺漏)、某頁不足上限即為取完(complete為true)。任一頁失敗時，已取得之各頁(自起點起連續無缺)照存、complete為false並列於failed，下次自新的末筆續抓。寫檔失敗時不再寫其後之月(免得留下中間缺月)，下次自已寫成之末筆續抓。
 * 不合格之月檔：比合格之最新月檔新者視為不存在(自合格者之末筆重抓，有新筆即覆寫)；本次取完、取得至少一筆且該月整月在請求之起點之後而無任何筆者，刪除該檔(交易所該月無資料)。較舊者不檢查(readFunding讀取時檢查並拋錯)。手動重置：刪除資料夾(下次自dayStart重抓)，或刪除自某月起之全部月檔(下次自剩餘之末筆續抓)；只刪中間之月檔不會被補回。
 * 讀不到既有之月檔(權限、占用、開檔數過多等；與檔案不存在、內容不合格分開)：找續抓之起點時讀不到者，於任何連網前以固定訊息'failed to read the data folder'(列舉)、'failed to read the state of a data file'(狀態)或'failed to read a data file'(內容)拒絕(不帶路徑，系統錯誤碼設於err.code)；寫入前重讀時讀不到者同寫檔失敗；刪除前重讀時讀不到者不刪除。既有之月檔皆不動，恢復可讀後之下次呼叫自行補齊。
 * 月檔之續抓、併入、原子寫入與刪除為monthStore.mjs之單一實作(與saveMetrics共用)。
 * 不使用K線之缺根紀錄('_gaps.json'、pending、nodata)：資金費率之「沒有」無法與「尚未結算」或「間隔改變」區分，故不標註、不寫紀錄檔。
 * dayStart只決定首次之起點；變更timeZone時既有月檔之時間字串不符而皆不合格，取完時依新時區自dayStart重抓覆寫(早於dayStart之月檔不動；建議改用新的fdData)。
 *
 * @async
 * @function saveFunding
 * @param {String} name - 資料名稱分類，例如幣種代號(如 BTC)；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} type - 資料類型分類，例如 'funding'；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} endpoint - 完整之 http:// 或 https:// 網址(不含空白與控制字元，不代為去除)：資金費率端點，例如 'https://fapi.binance.com/fapi/v1/fundingRate'
 * @param {String} symbol - 交易對，例如 'BTCUSDT'
 * @param {Object} [opt={}] - 可選設定參數(一般物件；undefined與null視為未給)
 * @param {*} [opt.proxy] - 已移除：給了(undefined與null以外之任何值)即拒絕，見downloadFunding
 * @param {String} [opt.dayStart='2020-01-01'] - 首次抓取之起始日(依timeZone之00:00，不早於1970-01-01T00:00:00Z)；已有合格之月檔者自其末筆續抓。決定資料口徑，給了而無效即拒絕
 * @param {String} [opt.timeZone='Asia/Taipei'] - 時間字串與月檔之分月所用之時區；決定資料口徑，給了而無效即拒絕
 * @param {String} [opt.fdData='./data'] - 儲存的根資料夾路徑(拒絕條件見saveData之〈根資料夾〉)；決定寫入目標，undefined與null視為未給(用預設)；指向一般檔案或資料夾建不起來時，於任何連網前以固定訊息'failed to create the data folder'拒絕(不帶路徑，系統錯誤碼設於err.code)
 * @param {Integer} [opt.limit=1000] - 每頁筆數(2~1000)
 * @param {Integer} [opt.timeRequestGap=3500] - 相鄰兩次請求至少相隔之毫秒數(見downloadFunding)
 * @param {Integer} [opt.retryTimes=3] - 請求失敗後之重試次數
 * @param {Integer} [opt.timeRetry=1000] - 重試之間隔基數(毫秒)
 * @param {Integer} [opt.timeRetryMax=60000] - 每次等待之上限(毫秒)
 * @param {Integer} [opt.timeRequest=30000] - 單一請求之逾時(毫秒)
 * @param {Boolean} [opt.useShowLog=false] - 是否顯示log
 * @param {Boolean} [opt.debug=false] - 執行參數因無效而改用預設時是否輸出警告
 * @param {Function} [opt.funLog] - 警告之出口(未給用console.warn)
 * limit、timeRequestGap、retryTimes、timeRetry、timeRetryMax、timeRequest、useShowLog為執行參數，給了而無效改用預設(不拋)。
 * @returns {Promise} resolve回傳物件 { fd, timeFrom, timeLast, added, segments, complete }，fd為資料夾之絕對路徑，timeFrom為本次請求之起點(時間字串，含)，timeLast為已存之末筆之時間字串(無則undefined)，added為本次新增之筆數，segments為本次寫入之月檔 [{ tag, n, added }](n為該檔之總筆數)，complete為本次是否取完且全部寫成；未取完時另含failed [{ ts, te, kind, httpStatus, code, attempts, page }](kind為requestRows之分類或'saveError')；name、type、endpoint、symbol、opt、dayStart、timeZone、fdData無效時於任何連網、建夾、寫檔前reject
 */
let saveFunding = async (name, type, endpoint, symbol, opt = {}) => {

    //check
    checkPathName(name, 'name')
    checkPathName(type, 'type')
    checkEndpoint(endpoint)
    checkStr(symbol, 'symbol')
    let rd = getNetReader('saveFunding', opt)

    //決定資料口徑與寫入目標之選項, 給了而無效即拋(先於任何連網、建夾、寫檔)
    let dayStart = readDayStart(rd)
    let timeZone = readTimeZone(rd, dayStart)
    let fdData = readFdData(rd)

    //執行參數(給了而無效改用預設)
    let { fo, fu, useShowLog } = readRunOpts('saveFunding', rd)

    //fd
    let fd = path.resolve(fdData, name, type, FUNDING_FOLDER)
    ensureFolder(fd) //先於任何連網建立(資料夾可為目錄連結), 建不起來即拋(固定訊息), 免得下載後才發現無處可存

    //sc, 續抓之起點: 合格之最新月檔之末筆時刻(含), 無則dayStart之00:00
    let sc = scanMonths(fd, timeZone, FUNDING_STORE)
    let startMs = sc.cursor ? sc.cursor.timeMs : time2ms(`${dayStart}T00:00:00`, timeZone) //起點小於1者由fetchFundingRows以1送出
    let endMs = Date.now()
    let timeFrom = ms2time(startMs, timeZone)

    if (useShowLog) {
        console.log(`get ${name} ${type} funding [${timeFrom}] -> [now] downloading...`)
    }

    //d, 分頁取得
    let d = await fetchFundingRows(endpoint, symbol, startMs, endMs, fo, fu, getFundingHooks(symbol, useShowLog))
    let failed = []
    if (!d.complete) {
        logFundingFail(symbol, d.fail)
        failed.push({ ts: ms2time(d.fail.startTime, timeZone), te: ms2time(endMs, timeZone), kind: d.fail.kind, httpStatus: d.fail.httpStatus, code: d.fail.code, attempts: d.fail.attempts, page: d.fail.page })
    }

    //w, 依月併入(寫檔失敗即不再寫其後之月)並刪除已確定無資料之不合格月檔(見monthStore.mjs之saveMonthRows)
    let w = saveMonthRows(fd, d.rows, timeZone, FUNDING_STORE, sc, startMs, d.complete)
    if (w.saveError) {
        failed.push({ ts: ms2time(w.saveErrorMs, timeZone), te: ms2time(endMs, timeZone), kind: 'saveError', httpStatus: null, code: null, attempts: 0, page: null })
    }

    let complete = d.complete && !w.saveError
    if (useShowLog) {
        console.log(`get ${name} ${type} funding [${timeFrom}] -> [now] ${complete ? 'finish' : 'incomplete'} added[${w.added}]`)
    }

    let r = {
        fd,
        timeFrom,
        timeLast: w.lastMs === null ? undefined : ms2time(w.lastMs, timeZone),
        added: w.added,
        segments: w.segments,
        complete,
    }
    if (size(failed) > 0) {
        r.failed = failed
    }
    return r
}


/**
 * 讀取已存之資金費率(saveFunding之資料夾'<fdData>/<name>/<type>/fundingRate/'之各月檔)，不連網、不寫檔。
 * 逐檔檢查(見parseFundingFile；各列須在其月之內，故跨檔亦不遞減)；任一月檔不合格即拋錯(訊息含檔名；處置：刪除該檔及其後之全部月檔，再以saveFunding續抓)；讀不到資料夾或月檔(權限、占用等)即拋固定訊息(同saveFunding；檔案不必刪除，恢復可讀後再讀)。
 *
 * @function readFunding
 * @param {String} fdData - 儲存的根資料夾路徑(拒絕條件見saveData之〈根資料夾〉)，同saveFunding之opt.fdData
 * @param {String} name - 資料名稱分類；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {String} type - 資料類型分類；儲存路徑之一段(單一資料夾名，規則同saveData)
 * @param {Object} [opt={}] - 可選設定參數(一般物件；undefined與null視為未給)
 * @param {String} [opt.timeZone='Asia/Taipei'] - 存檔時所用之時區(同saveFunding)；給了而無效即拋
 * @returns {Array} 回傳各筆之陣列(依時刻不遞減)，各筆為 { time, timeMs, rate, rateText, markPrice, rateType }(同downloadFunding)；資料夾不存在時為空陣列；fdData、name、type、opt、timeZone無效時拋錯
 * @example
 *
 * import { readFunding } from './src/saveFunding.mjs'
 *
 * let rs = readFunding('./data', 'BTC', 'funding')
 * // => [{ time: '2020-01-01T08:00:00', timeMs: 1577836800000, rate: -0.00012359, rateText: '-0.00012359', markPrice: null, rateType: 'Regular' }, ...]
 *
 */
let readFunding = (fdData, name, type, opt = {}) => {
    checkPathRoot(fdData, 'fdData')
    checkPathName(name, 'name')
    checkPathName(type, 'type')
    let rd = getReader('readFunding', opt)
    let timeZone = readTimeZone(rd)
    let fd = path.resolve(fdData, name, type, FUNDING_FOLDER)
    return readMonthRows(fd, timeZone, FUNDING_STORE)
}


export { FUNDING_FOLDER, FUNDING_STORE, monthTagOf, monthBounds, formatFundingLine, parseFundingFile, listMonthTags, readFunding }
export default saveFunding
