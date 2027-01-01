# w-dwdata-binance
A download tool for binance.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-dwdata-binance.svg?style=flat)](https://npmjs.org/package/w-dwdata-binance) 
[![license](https://img.shields.io/npm/l/w-dwdata-binance.svg?style=flat)](https://npmjs.org/package/w-dwdata-binance) 
[![npm download](https://img.shields.io/npm/dt/w-dwdata-binance.svg)](https://npmjs.org/package/w-dwdata-binance) 
[![npm download](https://img.shields.io/npm/dm/w-dwdata-binance.svg)](https://npmjs.org/package/w-dwdata-binance) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-dwdata-binance.svg)](https://www.jsdelivr.com/package/npm/w-dwdata-binance)

## 定位
幣安行情(K線、資金費率、持倉量與多空比)之下載、同步與週期彙整工具

## 何時用 / 不適用
- 適用:把幣安之 K 線(含溢價指數 K 線)下載為本機分段 CSV 並定時續抓(`saveData`、`syncData`),請求失敗時重試,交易所沒有之棒另行標註.
- 適用:K 線週期之原生格線與指定時區之界線不對齊時(例:台北之日線),改下載較小之原生週期後合併(`getIntervalPlan` 可先查取得方式,不連網).
- 適用:取得 USDⓈ-M 合約之資金費率歷史(`downloadFunding` 等),以及持倉量、多空比等 metrics 歷史(`downloadMetrics` 等,取自公開資料檔),並依週期彙整.
- 不適用:下單、取消與查詢帳戶等交易操作,請用 `w-exchange-binance`.
- 不適用:技術指標之計算,請用 `w-data-trade`.
- 不適用:WebSocket 即時推播與逐筆成交;本套件只以 HTTP GET 取公開端點與公開資料檔之資料.

## API 一覽
<!-- wpt:api:start files=WDwdataBinance.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDwdataBinance().downloadData | endpoint, symbol, timeStart, timeEnd, interval, [opt], [opt.timeZone], [opt.proxy], [opt.useConvertToCsv], [opt.retryTimes], [opt.timeRetry], [opt.timeRetryMax], [opt.timeRequest], [opt.useShowLog] | 下載指定時間區間內的 K 線數據(Kline)，並可選擇轉為 CSV 格式輸出。 |
| WDwdataBinance().saveData | name, type, endpoint, symbol, interval, [opt], [opt.dayStart], [opt.timeZone], [opt.fdData], [opt.proxy], [opt.useConvertToCsv], [opt.timeGrace], [opt.timeBudget], [opt.useDryRun], [opt.useShowLog], [opt.aggregateFrom], [opt.retryTimes], [opt.timeRetry], [opt.timeRetryMax], [opt.timeRequest], [opt.netFailTimes], [opt.noDataTimes], [opt.timeNoData], [opt.useResetGaps] | 根據指定的時間範圍與設定，自動抓取並儲存指定時長的幣種 K 線資料（Kline）。 |
| WDwdataBinance().syncData | name, type, endpoint, symbol, [opt], [opt.dayStart], [opt.interval], [opt.aggregateFrom], [opt.timeZone], [opt.fdData], [opt.proxy], [opt.useConvertToCsv], [opt.timeGrace], [opt.timeSyncInterval], [opt.useShowLog], [opt.debug], [opt.funLog], [opt.retryTimes], [opt.timeRetry], [opt.timeRetryMax], [opt.timeRequest], [opt.netFailTimes], [opt.noDataTimes], [opt.timeNoData] | 建立一個定時同步資料的任務，定期呼叫 saveData 以抓取與儲存幣種 K 線資料。 |
| WDwdataBinance().getIntervalPlan | interval, [opt], [opt.aggregateFrom], [opt.timeZone], [opt.dayStart] | 依週期鍵、時區與opt.aggregateFrom決定取得方式(直接下載原生週期或由較短之原生週期合併)、存檔資料夾名與基底週期。 |
| WDwdataBinance().readGaps | fdData, name, type, folder | 讀取某資料夾之暫無數據('pending')與已標註缺根('nodata')之各根(讀該資料夾之紀錄檔'_gaps.json')，不連網、不寫檔。 |
| WDwdataBinance().downloadFunding | endpoint, symbol, timeStart, timeEnd, [opt], [opt.proxy], [opt.timeZone], [opt.limit], [opt.timeRequestGap], [opt.retryTimes], [opt.timeRetry], [opt.timeRetryMax], [opt.timeRequest], [opt.useShowLog], [opt.debug], [opt.funLog] | 下載指定時間區間內之永續合約資金費率歷史(例如幣安'https://fapi.binance.com/fapi/v1/fundingRate')，回傳各筆。 |
| WDwdataBinance().saveFunding | name, type, endpoint, symbol, [opt], [opt.proxy], [opt.dayStart], [opt.timeZone], [opt.fdData], [opt.limit], [opt.timeRequestGap], [opt.retryTimes], [opt.timeRetry], [opt.timeRetryMax], [opt.timeRequest], [opt.useShowLog], [opt.debug], [opt.funLog] | 下載並儲存永續合約之資金費率歷史，可自上次已存之末筆續抓(重跑不重複、不遺漏)。 |
| WDwdataBinance().syncFunding | name, type, endpoint, symbol, [opt], [opt.proxy], [opt.dayStart], [opt.timeZone], [opt.fdData], [opt.timeSyncInterval], [opt.limit], [opt.timeRequestGap], [opt.retryTimes], [opt.timeRetry], [opt.timeRetryMax], [opt.timeRequest], [opt.useShowLog], [opt.debug], [opt.funLog] | 建立一個定時同步資金費率之任務，定期呼叫 saveFunding(自已存之末筆續抓)。可啟動與停止。 |
| WDwdataBinance().readFunding | fdData, name, type, [opt], [opt.timeZone] | 讀取已存之資金費率(saveFunding之資料夾'&lt;fdData>/&lt;name>/&lt;type>/fundingRate/'之各月檔)，不連網、不寫檔。 |
| WDwdataBinance().aggregateFunding | records, interval, [opt], [opt.timeZone], [opt.aggregateFrom], [opt.dayStart] | 依週期彙整資金費率：某根之資金費率 = 結算時刻落在該根[開始, 結束)內之各筆之和與筆數(含特別資金費率；只要一般者請先依rateType篩選)，各根之界線與同一組 interval、opt 之 saveData 之K線相同(見getIntervalPlan)：直接下載者以交易所之UTC格線起訖(1week開於週一UTC 00:00)，合併者以opt.timeZone(固定偏移)之界線起訖。 |
| WDwdataBinance().downloadMetrics | endpoint, symbol, timeStart, timeEnd, [opt], [opt.proxy], [opt.timeZone], [opt.timeRequestGap], [opt.retryTimes], [opt.timeRetry], [opt.timeRetryMax], [opt.timeRequest], [opt.useShowLog], [opt.debug], [opt.funLog] | 下載指定時間區間內之幣安USDⓈ-M合約之metrics歷史(公開資料檔，例如'https://data.binance.vision/data/futures/um/daily/metrics')，回傳各筆。 |
| WDwdataBinance().saveMetrics | name, type, endpoint, symbol, [opt], [opt.proxy], [opt.dayStart], [opt.timeZone], [opt.fdData], [opt.timeRequestGap], [opt.retryTimes], [opt.timeRetry], [opt.timeRetryMax], [opt.timeRequest], [opt.useShowLog], [opt.debug], [opt.funLog] | 下載並儲存幣安USDⓈ-M合約之metrics歷史(公開資料檔之日檔)，可自上次已存之末筆續抓(重跑不重複、不遺漏已取得之日)。 |
| WDwdataBinance().syncMetrics | name, type, endpoint, symbol, [opt], [opt.proxy], [opt.dayStart], [opt.timeZone], [opt.fdData], [opt.timeSyncInterval], [opt.timeRequestGap], [opt.retryTimes], [opt.timeRetry], [opt.timeRetryMax], [opt.timeRequest], [opt.useShowLog], [opt.debug], [opt.funLog] | 建立一個定時同步metrics之任務，定期呼叫 saveMetrics(自已存之末筆續抓)。可啟動與停止。 |
| WDwdataBinance().readMetrics | fdData, name, type, [opt], [opt.timeZone] | 讀取已存之metrics(saveMetrics之資料夾'&lt;fdData>/&lt;name>/&lt;type>/metrics/'之各月檔)，不連網、不寫檔。 |
| WDwdataBinance().aggregateMetrics | records, interval, [opt], [opt.timeZone], [opt.aggregateFrom], [opt.dayStart] | 依週期彙整metrics(各筆為5分鐘之快照)：某根之各欄 = create_time落在該根[開始, 結束)內、該欄有值之各筆中時刻最晚者之值(即該根結束前最近之快照；某欄於該根內皆無值者為null)，各根之界線與同一組 interval、opt 之 saveData 之K線相同(見readBarGrid、getIntervalPlan)：直接下載者以交易所之UTC格線起訖(1week開於週一UTC 00:00)，合併者以opt.timeZone(固定偏移)之界線起訖。 |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-dwdata-binance
```

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-dwdata-binance/blob/master/g-BTCUSDT.mjs)]
```alias
import WDwdataBinance from 'w-dwdata-binance'

function test() {

    //wdd
    let wdd = WDwdataBinance()

    //BTC
    let name = 'BTC'

    //price
    let type = 'price'

    //幣安API的klines
    let endpoint = 'https://api.binance.com/api/v3/klines'

    //BTCUSDT交易對
    let symbol = 'BTCUSDT'

    //p
    let p = wdd.syncData(name, type, endpoint, symbol, { useShowLog: true })

    //run
    p.run()

}
test()
//get BTC price ts[2020-01-02T11:00:00] -> te[2020-01-02T11:59:59] downloading...
//get BTC price ts[2020-01-02T11:00:00] -> te[2020-01-02T11:59:59] finish
//get BTC price ts[2020-01-02T12:00:00] -> te[2020-01-02T12:59:59] downloading...
//get BTC price ts[2020-01-02T12:00:00] -> te[2020-01-02T12:59:59] finish
//get BTC price ts[2020-01-02T13:00:00] -> te[2020-01-02T13:59:59] downloading...
//continuing...
```

## 用法
以不連網之函數示範;下列資金費率為示意值,實際紀錄取自 `downloadFunding` 或 `readFunding`.

```alias
import WDwdataBinance from 'w-dwdata-binance/src/WDwdataBinance.mjs'

let wdd = WDwdataBinance()

//查某週期於指定時區之取得方式: 台北之日線由8hr合併3根
let plan = wdd.getIntervalPlan('1day', { timeZone: 'Asia/Taipei' })
console.log(plan.mode, plan.base, plan.count, plan.key)
// => aggregate 8hr 3 1day_tz+0800_d20200101_from8hr

//依週期彙整資金費率(UTC之日)
let records = [
    { timeMs: Date.parse('2024-01-01T00:00:00Z'), rateText: '0.0001' },
    { timeMs: Date.parse('2024-01-01T08:00:00Z'), rateText: '0.0002' },
    { timeMs: Date.parse('2024-01-01T16:00:00Z'), rateText: '-0.00005' },
]
console.log(wdd.aggregateFunding(records, '1day', { timeZone: 'UTC' }))
// => [
// =>   {
// =>     time: '2024-01-01T00:00:00',
// =>     timeMs: 1704067200000,
// =>     sum: 0.00025,
// =>     sumText: '0.00025',
// =>     count: 3
// =>   }
// => ]

//下載與定時續抓(需連網):
//let rs = await wdd.downloadFunding('https://fapi.binance.com/fapi/v1/fundingRate', 'BTCUSDT', '2024-01-01T00:00:00', '2024-01-03T23:59:59', { timeZone: 'UTC' })
//wdd.syncData('BTC', 'price', 'https://api.binance.com/api/v3/klines', 'BTCUSDT', { interval: '1hr' }).run()
```

## HTTP and proxy

請求以 Node 內建之 `fetch` 送出(不依賴第三方 HTTP 用戶端)，只做 `GET`。本套件於 Node 24 上測試。

- 查詢參數以 `URLSearchParams` 組，接在端點既有之查詢字串之後(`#` 以後不送出)。端點只支援 `http` 與 `https`。
- 明給之標頭只有 `Accept: application/json`；其餘(`User-Agent: node`、`Accept-Encoding` 等)為內建 `fetch` 之預設。端點含帳密(`https://user:password@host/...`)者以 `Authorization: Basic` 標頭送出，轉址至他來源(origin)時不帶。
- 轉址依內建 `fetch` 跟隨(上限 20 次)；任何 HTTP 狀態皆依〈[Retry, pending data and missing bars](#retry-pending-data-and-missing-bars)〉分類。
- **console 之請求網址經遮罩**：只有 `downloadData`(及經由它之 `saveData`、`syncData`)於取不到數據時印出之 `url` 訊息帶請求網址(曾取得 2xx 回應之最終網址，否則空白)。網址帳密不出現；查詢字串中只有本套件自組之 `symbol`、`interval`、`startTime`、`endTime`、`limit`(名稱須完全相同，含大小寫)照常顯示，其餘各值(端點自帶或轉址帶入者，例如 `token`、`apiKey`、`signature`、`key`，不論鍵名)一律顯示為 `***`(參數名稱保留)；沒有值之段(沒有 `=`，或 `=` 之後只有 `=`，例如整段即權杖)整段顯示為 `***`：
    ```alias
    url https://relay.example.com/api/v3/klines?apiKey=***&symbol=BTCUSDT&startTime=1699920000000&endTime=1699927199000&interval=1h&limit=1000
    ```
    協定、主機與路徑照常顯示，**寫在路徑裡之權杖不會被遮**(例如 `https://host/<token>/api/v3/klines`；路徑中寫成 `token=<值>` 等憑證鍵值對者例外)。主機名稱以 `token`、`secret` 等憑證字樣結尾且帶埠號者，其後之內容可能一併顯示為 `***`。遮罩只作用於訊息，送出之請求不變。

**代理(proxy)是行程層級之設定**，本套件沒有代理選項。以環境變數 `NODE_USE_ENV_PROXY=1`(值須為 `1`)或啟動參數 `node --use-env-proxy` 啟用，再以 `HTTPS_PROXY`(`https` 端點，例如幣安)、`HTTP_PROXY`(`http` 端點)指定代理，`NO_PROXY` 指定不經代理之主機：

```alias
NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:8080 node g-BTCUSDT.mjs
```

- **未啟用時內建 `fetch` 不理會 `HTTPS_PROXY`、`HTTP_PROXY`，直接連線**(與舊版之差異見〈[Breaking changes](#breaking-changes)〉之「HTTP 改用 Node 內建 `fetch`」一項)。
- `opt.proxy` 已移除：`downloadData`、`saveData`、`syncData`、`downloadFunding`、`saveFunding`、`syncFunding`(與〈[Futures metrics history](#futures-metrics-history)〉之 `downloadMetrics`、`saveMetrics`、`syncMetrics`)給了(`undefined` 與 `null` 以外之任何值)即拒絕 `invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY`(先於任何連網、建夾、寫檔、啟動計時器)。1.0.81 以前此選項未生效。

## Intervals and day boundary

`saveData` 之 `interval` 與 `syncData` 之 `opt.interval` 為週期鍵(直接下載時亦為存檔子資料夾名)：

| 週期鍵 | 送交易所 | 每段時長 | 每段筆數 |
|---|---|---|---|
| `1m` | `1m` | 1 小時 | 60 |
| `3m` | `3m` | 3 小時 | 60 |
| `5m` | `5m` | 4 小時 | 48 |
| `15m` | `15m` | 12 小時 | 48 |
| `30m` | `30m` | 1 天 | 48 |
| `1hr` | `1h` | 2 天 | 48 |
| `2hr` | `2h` | 4 天 | 48 |
| `4hr` | `4h` | 8 天 | 48 |
| `6hr` | `6h` | 12 天 | 48 |
| `8hr` | `8h` | 16 天 | 48 |
| `12hr` | `12h` | 24 天 | 48 |
| `1day` | `1d` | 48 天 | 48 |
| `1week` | `1w` | 48 週 | 48 |

- 交易所之 `3d`(現貨與合約溢價指數之開盤對齊不同)、`1M`(每根長度不固定)、`1s`(合約不支援)不支援；不在上表之週期鍵(含交易所字串如 `'1h'`、`'1d'`)拋 `invalid interval: must be one of ...`。
- 交易所原生之格線以 UTC 為錨(`1day` 為 UTC 00:00，`1week` 為週一 UTC 00:00)。本套件不送交易所之 `timeZone` 參數(合約之 klines 與溢價指數 klines 不支援，帶了也被忽略)。
- 取得方式由 `opt.aggregateFrom` 決定，**未給(`undefined` 或 `null`)時一律為 `'auto'`，不分週期鍵**；可用 `getIntervalPlan(interval, opt)` 預先查得(不連網)：

| `aggregateFrom` | 得到 | 存檔資料夾 |
|---|---|---|
| `'auto'`(預設) | 原生格線於期間內之各偏移下皆與 `opt.timeZone` 之界線對齊者(例：台北之 `1m`、`5m`、`15m`、`30m`、`1hr`、`2hr`、`4hr`、`8hr`，UTC 之 `1day`，任何時區之 `3m`)直接下載原生週期，各根以交易所之 UTC 格線起訖；不對齊者下載能整除目標且對齊之最大原生週期後合併，各根以該時區之界線起訖(例：台北之 `1day` = 當地 00:00 ~ 24:00，由 `8hr` 合併 3 根；UTC+9 之 `4hr` 由 `1hr` 合併 4 根；UTC+5:30 之 `1hr` 由 `30m` 合併 2 根，`1day` 由 `30m` 合併 48 根) | 直接下載者為 `<週期鍵>`；合併者為 `<週期鍵>_tz<±HHMM>_d<dayStart>_from<基底>`(例 `1day_tz+0800_d20200101_from8hr`)，基底存於 `<基底>_tz<±HHMM>_d<dayStart>`(例 `8hr_tz+0800_d20200101`) |
| `'none'` | 一律直接下載原生週期，各根以交易所之 UTC 格線起訖；`opt.timeZone` 只決定時間字串之標示與分段起點(例：台北之 `1day` 各根標為 `YYYY-MM-DDT08:00:00`) | `<週期鍵>` |
| 週期鍵(如 `'1hr'`) | 以之為基底合併(須能整除目標且其格線與時區之界線對齊，否則拋 `invalid opt.aggregateFrom: must be an interval that divides interval and aligns with the boundaries of timeZone`)；與目標相同且於各偏移下皆對齊者即直接下載 | 同 `'auto'` 之合併者 |

- `aggregateFrom` 給了而無效(非字串、非 `'auto'`／`'none'`／上表之週期鍵)即拋 `invalid opt.aggregateFrom: must be one of auto, none, ...`，不改用預設(改用預設會使輸出之界線靜默錯置)。週期鍵、`aggregateFrom`、`timeZone` 無效時之拋錯皆先於任何連網、建夾、寫檔，訊息不帶輸入值。
- 合併所用之基底與合併之輸出皆不與直接下載之 `<週期鍵>` 資料夾共用；資料夾名含偏移與 `dayStart`，故同一 `fdData` 下以不同時區或不同 `dayStart` 呼叫者各用各的資料夾，不會互相覆蓋或錯位(代價：同時直接下載同一週期者會重複下載)。讀取合併之序列請用回傳之 `aggregate.fd`，或以 `getIntervalPlan(...).key` 組路徑。
- 合併之規則：開 = 首根之開、高 = 最高、低 = 最低、收 = 末根之收；量、成交額、筆數、主動買入之量與額 = 十進位精確加總(不以科學記號輸出)；開始時間 = 首根之開始時間、結束時間 = 末根之結束時間。數值之判定與下載相同(收科學記號，前後不得帶空白)，不合格者該目標根不輸出(`invalidBase`)。基底不齊、未收棒加寬限(`opt.timeGrace`)或擷取於收棒前之目標根不輸出，列於回傳之 `aggregate.missing`。
- **不同基底之結果可能不同**：交易所於少數維護日各週期之資料不一致(實測溢價指數由 `8hr` 與由 `4hr` 合併之台北日線，2020 ~ 2026 年約 10 日不等，多為筆數欄；價格無此現象)。需與既有資料可比、或要長期穩定者，請明給 `aggregateFrom`(基底週期鍵)。
- **價格與溢價指數須同基底同界線**：請以相同之 `aggregateFrom`(或同一個基底週期鍵)與 `timeZone`、`dayStart` 呼叫，並比對兩者回傳之 `aggregate.key`(或 `getIntervalPlan(...).key`)是否相同。
- 須合併時 `timeZone` 須為固定偏移(每根等長，不提供 23 或 25 小時之日)：有日光節約時間、或於 `dayStart` 至現在後 1 年內改過偏移之時區拋 `invalid opt.timeZone: must be a fixed-offset time zone without daylight saving time, ...`，請改給固定偏移(如 `'Etc/GMT+5'`、`'Etc/GMT-8'`；執行環境之 Intl 支援偏移字串時亦可 `'-05:00'`、`'+08:00'`)。`'auto'` 而原生格線於各偏移下皆對齊者(例：有日光節約之時區之 `3m`、`1hr`)為直接下載，不要求固定偏移，但於日光節約回撥之一小時內，時間標示會重複。偏移須為 0 或絕對值至少 30 分(`invalid opt.timeZone: must be zero or a UTC offset of at least 30 minutes`)；時區須為執行環境可辨識之 IANA 時區名(`invalid opt.timeZone: must be an IANA time zone name on this runtime, e.g. 'Etc/GMT-8'`)。
- 時間標示、檔名與請求之起訖只依 `timeZone`，與執行主機之時區(含其日光節約時間)無關。
- `downloadData` 之 `timeStart`、`timeEnd` 收下列寫法(日期與時刻間之 `T` 可為一個空白)，其餘(如 `'2023/11/14'`、`'Nov 14 2023'`)與不存在之日期或時刻(如 `'2024-02-30'`、`'24:00'`；次日 0 時請寫次日之 `00:00`)於任何請求之前拒絕。換算後之時刻須在 1970-01-01T00:00:00Z 至 9999-12-31T23:59:59.999Z 之間(帶不帶時差相同)，文字之年份亦不得早於 1970。

| 寫法 | 例 | 解讀 |
|---|---|---|
| `YYYY-MM-DD` | `'2024-01-01'` | `opt.timeZone` 之該日 00:00 |
| `YYYY-MM-DDTHH:mm`、`YYYY-MM-DDTHH:mm:ss`、`YYYY-MM-DDTHH:mm:ss.SSS` | `'2024-01-01T08:00:00'` | `opt.timeZone` 之時刻 |
| 上列時刻之尾端加 `Z` 或 `±hh:mm` | `'2024-01-01T00:00:00Z'`、`'2024-01-01T08:00:00+08:00'` | 依其時差，與 `opt.timeZone` 無關 |

- `timeZone` 有日光節約時間者，秋季重複之一小時內之時間字串(`timeStart`、`timeEnd`、`dayStart` 之 00:00、分段之起點)恆取較早者，與執行之季節無關(`downloadData` 要指定較晚者請帶時差，如 `'2024-11-03T01:30:00-05:00'`)；春季跳過之時刻往後推移該時段之長度。直接下載之各分段為「本段起點至下一段起點」，故切換日之資料不缺、不重複：秋季之分段多出該小時之根(兩次出現之時間標示相同，依時序排列)，春季整段落在跳過之時段者沒有內容而不請求。該小時第二次出現之根缺漏時不列於 `gaps`(`gaps` 以時間字串記各根，無法與第一次出現分辨)，該段每次執行皆重抓；兩次出現須分辨者請改用 `'UTC'` 或固定偏移之時區。

## Retry, pending data and missing bars

抓與用分開：本套件只負責抓、重試與標註「交易所沒有這根」；遇缺數據時怎麼用(略過、不下單等)由使用端決定。

- **重試**：每段之請求失敗時重試 `opt.retryTimes`(預設 3)次，第 i 次前等 `opt.timeRetry × 3^(i−1)` 毫秒(預設 1、3、9 秒，每次不超過 `opt.timeRetryMax`，預設 60 秒)；單一請求逾時 `opt.timeRequest`(預設 30 秒，原無逾時而可永久卡住)。重試之情形：連線錯誤、逾時、HTTP 5xx、429(有 `Retry-After` 且不超過 `timeRetryMax` 時依之：收非負整數秒，或 HTTP 日期之三種標準寫法 `Sun, 06 Nov 1994 08:49:37 GMT`、`Sunday, 06-Nov-94 08:49:37 GMT`、`Sun Nov  6 08:49:37 1994`；有多個值時只看第一個；不合格式或日期不存在者視為未給)、403、HTTP 2xx 而回應無效；400 與其餘 4xx 不重試。有效回應為陣列且各列皆合格(空陣列亦有效)：每列至少 11 欄，開盤與收盤時間為毫秒時間戳，開高低收量為數字或十進位之數字字串(可為科學記號，如 `1e-7`；前後不得帶空白)，其餘四欄(成交金額、筆數、主動買入量與額)不為空，為數值者前後亦不得帶空白；任一列不合格即整個回應無效。請求成功時不多送請求、不多等待。公開之 `downloadData` 亦重試(回傳值之型別不變)。
- **停止本次執行之後續請求**(續送會延長封鎖或白等)：418(IP 封鎖)；429 之 `Retry-After` 超過上限或用盡重試；403(防火牆封鎖)用盡重試；連續 `opt.netFailTimes`(預設 3，0 為不停止)段皆為連線層失敗(連線錯誤、逾時)。未送之段列入 `failed`(`attempts: 0`)。
- **每次嘗試之分類**(以根為單位)：應有之根 = 分段請求起訖內之 UTC 原生格點且已收棒加寬限者(名目收棒 + `timeGrace` ≤ 該次請求前之時刻)。

| 該次嘗試 | 該根 |
|---|---|
| HTTP 2xx 有效回應且含該根 | 有數據(清除其紀錄) |
| HTTP 2xx 有效回應而不含該根(含空陣列) | 有效觀察(`lastKind: 'missing'`) |
| HTTP 4xx/5xx(400、403、418、429 除外)，且同一 K 線端點於本次執行對別的分段回過 2xx 有效回應 | 有效觀察(`lastKind: 'httpError'`) |
| 同上而本次沒有任何 2xx 有效回應(例：只下載單一分段而該段回錯誤、端點路徑有誤而一律 404)；連線錯誤、逾時；400(參數錯誤)、403、418、429；2xx 而回應無效；3xx 等其餘非 2xx(如代理之轉址頁面) | 不算觀察(只累計既有紀錄之 `uncounted`) |

- **標註缺根**：有效觀察(每次執行每根至多 1 次)累計 ≥ `opt.noDataTimes`(預設 3)且首次與最近一次相隔 ≥ `opt.timeNoData`(預設 604800000 毫秒 = 7 天)時，於該次有效觀察標註為 `nodata`，之後該段若只缺已標註之根即為完整而不再請求；未達者為 `pending`(暫無數據)，其分段每次執行都重抓(`items[].reason` 為 `'pending'`)。不算觀察之嘗試不改有效觀察之次數與時刻，故斷線期間不會被標註。標註後不定期重新確認。「相隔」依主機之時鐘：主機時鐘向前跳會提早標註。
- **紀錄檔**：每個資料夾一個 `_gaps.json`，與分段 CSV 同夾(分段只讀 `.csv`，紀錄檔與其暫存檔 `_gaps.json.<pid>-<時間>-<隨機>.tmp` 不會被當成分段)；只在該資料夾有 `pending` 或 `nodata` 之根時存在，沒有時不存在(沒有缺根時不新增任何檔)，合併時只放在基底資料夾。每次執行讀一次、有變動才以「寫暫存檔再改名」覆寫；各範圍帶所屬分段 `tag`，同一分段內連續且紀錄相同之根合併為一個範圍(跨分段不合併)，檔內每個範圍一列。讀取時逐範圍檢查(檔頭之 `v`、`interval`、`timeZone`；`tag` 為 14 位數字；狀態、次數、時刻；`from` 於原生格線上且於該 `tag` 之分段請求起訖內；`n` 與 `to` 一致；全檔各範圍不重疊；有日光節約之時區之直接下載，跨回撥之分段實際比名目長 1 小時，故容許 2 小時餘裕)，檔案超過 64 MiB 或大括號之數量遠多於合法範圍之可能數量(以空物件灌滿)者亦同；不合格者整檔視為無紀錄(不拋錯、不提早標註，重新累計，下次寫入時以正確內容覆蓋，無紀錄則刪除)。檔頭之 `interval` 或 `timeZone` 與本次呼叫不符者亦視為無紀錄(直接下載者變更 `timeZone` 時請改用新的 `fdData`，同分段檔之限制)。上限之理由：最壞情形為最小週期(`1m`，每段 1 小時)自 2017 年至今約 8 萬個分段皆為上市前，每段一個範圍(約 330 位元組)約 27 MB，上限取其 2 倍餘。
- **讀不到既有之檔案**(無權限、被占用等；與不存在、內容不合格分開)：紀錄檔、分段檔、合併分段檔讀不到時 `saveData` 以固定訊息 reject，不覆寫、不刪除讀不到之檔，下一次執行自行補做；`readGaps` 讀不到紀錄檔時拋 `failed to read the gap record file`。各情形見〈[Breaking changes](#breaking-changes)〉之「讀不到狀態時改為失敗」。
- **手動重置**：刪除紀錄檔，或對 `saveData` 給 `opt.useResetGaps: true`(本次先刪除期間內各分段之範圍並寫入，期間外之分段之範圍不動；乾跑不刪；`syncData` 不透傳)。`useResetGaps` 只有 `true` 為啟用，其餘值視為未給(不拋)。
- **回傳**(只在非空時出現；請求皆成功且無缺根時回傳與既有相同)：`failed: [{ tag, ts, te, kind, httpStatus, code, attempts, counted }]` 為本次請求失敗之分段(`counted` 為是否為有效觀察，`false` 即「本次未問到」)；`gaps: [{ tag, from, to, n, state, validCount, firstValid, lastValid, lastKind, lastHttpStatus, lastCode, uncounted, lastUncountedKind, markedAt }]` 為期間內(`dayStart` 至現在之各段)全部 `pending` 與 `nodata` 之根(取自該資料夾之紀錄檔)。不呼叫 `saveData` 而讀取：`readGaps(fdData, name, type, folder)`(不限期間；亦掛於 `WDwdataBinance()`；合併者之基底之 `folder` 為 `getIntervalPlan(...).baseKey`)。

`_gaps.json` 之內容(每範圍一列，此處為排版而折行)：

```json
{
  "v": 1,
  "interval": "4hr",
  "timeZone": "Asia/Taipei",
  "ranges": [
    {"tag":"20200215000000","from":"2020-02-19T20:00:00","to":"2020-02-19T20:00:00","n":1,"state":"pending",
     "validCount":1,"firstValid":"2026-11-19T03:11:01.128Z","lastValid":"2026-11-19T03:11:01.128Z",
     "lastKind":"missing","lastHttpStatus":200,"lastCode":null,
     "uncounted":0,"lastUncountedKind":null,"markedAt":null}
  ]
}
```

**新選項**(`opt`；`downloadData`、`saveData`、`syncData` 之適用見表；`syncData` 於建立時檢測並透傳給 `saveData`)：

| 選項 | 預設 | 適用 | 意義 | 給了而無效 |
|---|---|---|---|---|
| `retryTimes` | 3 | `downloadData`、`saveData`、`syncData` | 請求失敗後之重試次數(非負整數；0 = 不重試) | 改用預設 |
| `timeRetry` | 1000 | 同上 | 退避之基數(毫秒，非負整數，上限 2147483647) | 改用預設 |
| `timeRetryMax` | 60000 | 同上 | 每次等待之上限(毫秒，非負整數，上限 2147483647)；`Retry-After` 超過即停止本次執行 | 改用預設 |
| `timeRequest` | 30000 | 同上 | 單一請求之逾時(毫秒，正整數，上限 2147483647) | 改用預設 |
| `netFailTimes` | 3 | `saveData`、`syncData` | 連續此數之分段皆為連線層失敗時停止本次執行(非負整數；0 = 不停止) | 改用預設 |
| `noDataTimes` | 3 | `saveData`、`syncData` | 標註所需之有效觀察次數(正整數) | **拋** `invalid opt.noDataTimes: must be a positive integer` |
| `timeNoData` | 604800000 | `saveData`、`syncData` | 標註所需之首末有效觀察相隔(毫秒，非負整數) | **拋** `invalid opt.timeNoData: must be a non-negative integer` |
| `useResetGaps` | false | `saveData` | 本次先刪除期間內各分段之紀錄 | 只有 `true` 為啟用，其餘視為未給 |

- `opt` 本身只有 `undefined` 與 `null` 視為未給；給了而非一般物件(原型為 `Object.prototype` 或 `null` 者為一般物件，判定同 wsemi 之 `isPlainObj`，不讀 `Symbol.toStringTag`；字串、數值、布林、陣列、函數、`Map`、`Date`、類別實例、已撤銷之 Proxy 等皆非)者拒絕 `invalid opt: must be a readable object`(`downloadData`、`saveData`、`syncData`、`getIntervalPlan`，與資金費率函數同一判定)。`opt.proxy`、`opt.fdData`、`opt.timeSyncInterval` 只讀 `opt` 之自有屬性(繼承之鍵視為未給)，每次呼叫只讀一次。
- `undefined`、`null` 視為未給(用預設)。整數類接受數字字串(如 `'3'`、`' 50 '`、`'1e3'`)並轉為數值後使用；非整數、`Infinity`、`NaN`、`'0x10'`、超出安全整數或超出上限者為無效。
- `noDataTimes` 與 `timeNoData` 決定何時永久標註為缺根、之後不再抓(改用預設會使資料靜默缺漏)，故給了而無效即拋(先於任何連網、建夾、寫檔；`saveData` 為 reject，`syncData` 於建立時同步拋，未啟動計時器)，訊息不帶輸入值；其餘為執行參數，無效改用預設(不拋)。
- **合併**：`aggregate.missing` 中 `reason: 'gap'` 之元素，於缺之基底根有紀錄或其分段本次請求失敗時另含 `cause`(最嚴者：`'unobserved'` 基底分段本次請求失敗而無資料 > `'unknown'` 尚未嘗試 > `'pending'` > `'nodata'`)與 `causes: { pending, nodata, unobserved, unknown }`(根數)，含 `pending` 者另含 `validCount`(最少)與 `firstValid`(最早)；缺之基底根全為 `'unknown'`(無紀錄且本次未失敗，例：`timeBudget` 留待下次之基底段、分段檔殘缺)時不附(同既有)。基底第一段請求失敗時，其目標根原被當成上市前而不列入 `missing`，現列入(不論該失敗是否為有效觀察)；真正上市前(未失敗)之 `pending`、`nodata` 照舊不列(可由 `gaps` 查得)。
- 使用端之實測(2026-11-19，公開端點；本庫之測試只連本機假交易所，未重驗)：交易所之「沒有該根」皆為 HTTP 200 而缺根(上市前與未來為空陣列；已下架之交易對仍回其舊資料)，錯誤回應只見於參數錯誤；現貨 ETHUSDT 與 BTCUSDT 之 4h 於 2020-02-19 12:00(UTC)缺 1 根。

### Breaking changes

相對於 1.0.59 之 `saveData`／`syncData`(各項之修前、修後行為有對應測試，見 `sgud/rule/rulebook.md`)。盤點既有呼叫是否受影響：對各呼叫之 `interval` 與 `opt`(`timeZone`、`dayStart`)執行 `getIntervalPlan(interval, opt)`(不連網)，`mode` 為 `'aggregate'` 者改為合併，拋錯者為下列被收嚴之情形，`mode` 為 `'native'` 且 `key` 同 `interval` 者不受影響。

- **`aggregateFrom` 之預設一律為 `'auto'`**(1.0.59 無此選項，一律直接下載)：既有之 `1m`、`5m`、`15m`、`30m`、`1hr`、`4hr` 於 `Asia/Taipei`(預設)與 `UTC` 下仍為直接下載，請求、資料夾、檔名、內容與回傳皆不變；於目標之原生格線與 `timeZone` 之界線不對齊之時區(例：UTC+5:30 之 `1hr`、UTC+9 之 `4hr`)改為依該時區之界線合併(存於新資料夾、回傳多一個 `aggregate`)；於有日光節約之時區而須合併者(例：`America/New_York` 之 `4hr`)改為拋錯。需保持原生格線者請明給 `aggregateFrom: 'none'`。時區之偏移依 `dayStart` 前 1 天至現在後 366 天計，故 `dayStart` 早於 1980 年之 `Asia/Taipei`(歷史上曾有日光節約)亦視為有日光節約，其須合併者(如 `4hr`)拋錯。
- 不支援之週期鍵之錯誤訊息由 `invalid interval[<值>]`(並先印出週期表)改為 `invalid interval: must be one of <各週期鍵>`，不回顯輸入值、不再印週期表；非字串之 `interval` 亦同(原為 `invalid interval`)。原型鏈成員名(如 `'constructor'`、`'toString'`)原被接受(不下載任何分段、卻建立同名資料夾)，現同為不支援而拋錯。
- `timeZone` 無效(IANA 時區名不被執行環境辨識、絕對值小於 30 分之非零偏移)時，改於任何連網、建夾、寫檔前拋 `invalid opt.timeZone: ...`(原於建立分段資料夾後才拋原生錯誤)。
- `syncData` 於建立時即檢查 `interval`、`aggregateFrom`、`timeZone`，無效即拋(未啟動計時器)；原為每輪於 `saveData` 失敗而只印錯誤。
- 重試、暫無數據與缺根之標註(相對於 1.0.61；請求皆成功且沒有缺根時，請求(含標頭)、檔案(名稱、內容、修改時間)、console 輸出與回傳皆不變)：請求失敗時多送至多 3 次請求並等待(預設共約 13 秒；公開之 `downloadData` 亦然)；不回應者 30 秒逾時(原永久卡住)；HTTP 2xx 而回應非陣列者改為重試，每次嘗試各印一行 `invalid response for symbol[...]`(原印一次)；請求失敗之 console 訊息由印出整個錯誤物件改為 `can not get k-data for symbol[<交易對>] kind[...] status[...] code[...] attempts[...]`；418、429 超過上限或用盡重試、403 用盡重試、連續 3 段連線層失敗後不再送出本次之後續請求；有缺根之資料夾新增紀錄檔 `_gaps.json`(每資料夾一個)、`items[].reason` 改為 `'pending'`、回傳多 `failed`／`gaps`，標註後不再請求該段(原每輪重抓)；`aggregate.missing` 之 `'gap'` 元素於缺之基底根有紀錄或本次失敗時多 `cause`、`causes`(與 `validCount`、`firstValid`)；基底第一段請求失敗時其目標根改為列入 `missing`；`WDwdataBinance()` 多 `readGaps`。新選項之檢測：`noDataTimes`、`timeNoData` 給了而無效即拋 `invalid opt.<名稱>: must be <種類>`(`saveData` 為 reject、`syncData` 於建立時拋)，其餘新選項(`retryTimes`、`timeRetry`、`timeRetryMax`、`timeRequest`、`netFailTimes`)無效改用預設、`useResetGaps` 只有 `true` 為啟用；整數類接受數字字串並轉為數值。資料夾內除分段 CSV 外，可能多出 `_gaps.json`(讀取分段者請只取 `.csv`)。
- **路徑參數收嚴與同步間隔**(相對於 1.0.80；合法值之請求(含標頭)、檔案(名稱、內容、修改時間)、console 輸出與回傳皆不變)：
    - 組成儲存路徑之一段之參數——`name`、`type`(`saveData`、`syncData`、`readGaps`，及資金費率之 `saveFunding`、`syncFunding`、`readFunding`)與 `readGaps` 之 `folder`——須為單一資料夾名：非空字串，且不含 `/` 與反斜線、不為 `.` 與 `..`、不含 NUL 與其他控制字元、不含 `<>:"|?*`(冒號含磁碟機代號，如 `'D:'` 會使路徑離開 `fdData`)、尾端不為點或空白、不為 Windows 保留裝置名(`CON`、`PRN`、`AUX`、`NUL`、`CONIN$`、`CONOUT$`、`COM0`~`COM9`、`LPT0`~`LPT9` 與上標數字者；不分大小寫，含加副檔名者如 `nul.txt`)。各平台同一判定。
    - 1.0.80 之 K 線函數接受這些值：例如 `'..'` 與 `'D:'` 使檔案寫到 `fdData` 以外之處，`'a/b'` 建出多層資料夾。原以分隔字元分子資料夾者，請把上層併入 `fdData`(例：`name: 'crypto/BTC'` 改為 `fdData: './data/crypto'`、`name: 'BTC'`，路徑相同)。
    - `saveData`、`syncData` 之 `opt.fdData`(儲存之根資料夾)只有 `undefined` 與 `null` 視為未給而用 `'./data'`；給了而無效者拒絕：非字串(例如 `7`、`false`、陣列、物件、包裝物件)、空字串、含 NUL、讀取時拋錯(與資金費率函數相同)。1.0.80 把非字串與空字串靜默改為 `'./data'`、使資料寫到使用端未指定之處。`readGaps` 之 `fdData`(必要引數)為非字串、空字串或含 NUL 者拒絕。`fdData` 為使用端指定之路徑，可含分隔字元與 `..`。
    - 拒絕先於任何連網、建夾、寫檔、啟動計時器：`saveData` 為 reject，`syncData`(未啟動計時器)與 `readGaps` 同步拋錯。訊息為 `invalid <名稱>: must be a non-empty string`、`invalid <名稱>: must not contain a NUL character` 或 `invalid <名稱>: must be a single folder name (...)`，不帶傳入之值。K 線函數之 `name`、`type`(與 `readGaps` 之 `fdData`、`folder`)非字串或空字串時，訊息由 `invalid name` 等改為上列格式。
    - `syncData` 之 `opt.timeSyncInterval` 之判定改與 `syncFunding` 相同：須為 1 ~ 2147483647 之整數(數字，或十進位之數字字串且轉換後無精度遺失)，否則改用預設 60000。超過 2147483647 者(含數字字串)原使計時器每 1 毫秒觸發，形同不節制請求。1.0.80 另接受下列寫法並轉為整數，本版一律視為無效：
        - 十六進位、二進位、八進位之字串，前後有空白者亦同：`'0x10'`(原用 16)、`'0X10'`(16)、`'0b11'`(3)、`'0o17'`(15)。
        - 轉換為數字時遺失精度、原值並非整數之十進位字串：`'1000.0000000000000001'`(原用 1000)、`'0.9999999999999999999'`(1)、`'2147483646.9999999999'`(2147483647)、`'2147483647.0000000001'`(2147483647)。
    - 其餘十進位寫法(如 `'5000'`、`' 600000 '`、`'+7'`、`'1E+3'`、`'1000.0'`、`'.5e1'`)之行為不變。`opt.debug` 為 `true` 時，因無效而改用預設者輸出警告(`opt.funLog` 或 `console.warn`，不含傳入之值)。
    - 盤點既有呼叫是否受影響：確認各呼叫之 `name`、`type` 與 `readGaps` 之 `folder` 符合上列規則(本套件自訂之資料夾名，如週期鍵與 `getIntervalPlan` 之 `key`、`baseKey`，皆符合)；`opt.fdData` 之值來自設定檔、環境變數或命令列者，確認未給時為 `undefined` 或 `null`(空字串會被拒絕)；`syncData` 之 `opt.timeSyncInterval` 以字串傳入者，確認為十進位整數。
- **HTTP 改用 Node 內建 `fetch`，代理與 `opt` 之判定收嚴**(相對於 1.0.81；合法值且請求皆成功、取得數據時，請求網址、檔案(名稱、內容、修改時間)、console 輸出與回傳值皆不變)：
    - 移除依賴 `axios`，請求以內建 `fetch` 送出(見〈[HTTP and proxy](#http-and-proxy)〉)。執行環境須有內建 `fetch`(Node 18 以上)；下述之環境代理設定以 Node 24 實測。
    - `opt.proxy` 給了即拒絕(原被忽略)：`downloadData`、`saveData`、`syncData` 與資金費率之 `downloadFunding`、`saveFunding`、`syncFunding`。以同一個物件傳給多個函數者，請移除此鍵(`readFunding`、`aggregateFunding`、`getIntervalPlan` 不檢查它)。
    - `downloadData`、`saveData`、`syncData`、`getIntervalPlan` 之 `opt` 給了而非一般物件者拒絕 `invalid opt: must be an object`(原靜默視為沒有任何選項)。
    - 1.0.81 之套件進入點(`dist`)與 `src/` 之檔於 Node 所走之 `axios` 路徑不同，行為原本即有差異；本版兩者一致。**以套件進入點使用者**所見之改變：
        - 標頭只有兩項改變：`User-Agent` 由 `axios/<版本>` 改為 `node`；`Accept` 由 `application/json, text/plain, */*` 改為 `application/json`。
        - 取得 2xx 而無數據(含回應不合格)時之 `url` 訊息由空白改為請求網址，經遮罩：不含帳密，端點自帶之查詢值顯示為 `***`(見〈[HTTP and proxy](#http-and-proxy)〉)。
        - 取不到回應時之 `code`(console 訊息與 `failed[].code`)由多為 `ERR_NETWORK`(部分為 `null`)改為具體代碼，如 `ECONNREFUSED`、`ECONNRESET`、`ENOTFOUND`、`ERR_BAD_RESPONSE`、`ERR_INVALID_URL`、`ERR_FR_TOO_MANY_REDIRECTS`；`timeRequest` 到期仍為 `ERR_CANCELED`。無法解析之 HTTP 回應為 `null`；端點為 `http`、`https` 以外之協定者為 `ERR_BAD_REQUEST`(原支援 `data:`)。
        - 分類(`kind`)只有一項改變：連線建立逾 10 秒、或等待回應標頭、本體逾約 300 秒者，由 `network` 改為 `timeout`(`code` 為 `ETIMEDOUT`；重試與停止之處置相同)。
        - 代理、連線與回應之等待上限、轉址次數、保留埠之限制與原本相同。
    - **直接匯入 `src/` 之檔者**另有：
        - **代理**：原自動使用環境變數 `HTTP_PROXY`、`HTTPS_PROXY`；本版只在 `NODE_USE_ENV_PROXY=1` 或 `--use-env-proxy` 時使用，未啟用即直接連線(不會報錯)。
        - 標頭：`Accept-Encoding` 由 `gzip, compress, deflate, br` 改為內建 `fetch` 之預設(`https` 為 `br, gzip, deflate`，`http` 為 `gzip, deflate`)；多 `Accept-Language: *`、`Sec-Fetch-Mode: cors`。
        - 連線建立上限 10 秒、等待回應標頭與本體各上限約 300 秒(皆仍歸為 `timeout` 而重試，`timeRequest` 大於 300000 時以 300 秒為準)；轉址上限 20 次(原 21 次)；內建 `fetch` 拒絕連向少數保留埠(如 6000、10080)，該情形與無法解析之 HTTP 回應之 `code` 為 `null`。
        - `url` 訊息改為經遮罩(見〈[HTTP and proxy](#http-and-proxy)〉)：端點含帳密者不再帶帳密；端點自帶或轉址帶入之查詢值由原樣改為 `***`。
    - `symbol` 含 `: $ , ! ' ( ) ~` 者，查詢字串中該字元可能改為百分比編碼(伺服器解碼結果相同；交易所之交易對不含這些字元)。
- **參數檢測改用 wsemi 之共用函數**(相對於 1.0.82；依賴 wsemi 1.9.91 以上；合法值之請求、檔案、console 輸出與回傳皆不變)：
    - `opt` 本身非一般物件時之訊息由 `invalid opt: must be an object` 改為 `invalid opt: must be a readable object`(全部 10 個函數；與 wsemi 之 `getOptReader` 一致)。一般物件改依原型判定(wsemi `isPlainObj`；帶 `Symbol.toStringTag` 之 `opt` 於判定時不再被暫時改寫該屬性)：`arguments` 物件與模組命名空間物件原被拒絕，現為一般物件；其餘之判定不變。
    - 組成路徑之一段之參數(`name`、`type`、`readGaps` 之 `folder`)不合格時之訊息由 `must be a single folder name (...)` 改為 `must be a single file or folder name (...)`(wsemi `chkPath`；合格與否之判定不變)。
    - 資金費率函數之選項，與 K 線函數之 `opt.proxy`、`opt.fdData`、`opt.timeSyncInterval`，只讀 `opt` 之自有屬性：加在 `Object.prototype` 之同名鍵不再被讀取(視為未給)。
    - `aggregateFunding` 之 `records` 各筆須為一般物件：類別實例、`Map`、`Date` 原被接受(以其屬性讀 `timeMs`、`rateText`)，現拒絕 `invalid records[<i>]: must be an object`；已撤銷之 Proxy 之訊息由 `must be a readable object` 改為 `must be an object`。
    - `opt.debug` 為 `true` 時，執行參數(資金費率之 `limit` 等與兩個同步函數之 `timeSyncInterval`)讀取時拋錯者(存取器)亦輸出警告(原只改用預設、不警告)。
- **日期之判定改用 wsemi 之日期函數**(相對於 1.0.88；依賴 wsemi 1.9.97 以上；合法值之請求、檔案、console 輸出與回傳皆不變，只影響本套件不會寫出之損毀內容)：
    - 分段檔末列之開始或結束時間為不存在之日期時刻(例如 `2024-02-30T00:00:00`、`24:00:00`)者視為末列殘缺而重抓(原只比對字面，解析時進位至次日)。
    - 資金費率與 metrics 之月檔，任一列之時間字串為不存在之日期時刻者整檔不合格(原只比對字面，中間列照收)；月檔名之年份未滿 1000 者改依該年月檢查各列(原不檢查，任何月份之列皆收)。
- **時間值之下限統一為 `1970-01-01T00:00:00Z`**(相對於 1.0.88)：幣安 API 之 `startTime`、`endTime` 為此時刻起之毫秒，更早者本即無效；古年份原另經時間函式庫靜默換成別的年份(例如 `'0099-12-31'` 自 1999-12-31 起下載)。公開函數之 `opt.dayStart`、`timeStart`、`timeEnd` 須同時滿足：文字帶四位數且為 1970 以後之年份；依該函數之 `timeZone` 換算之毫秒不為負(例如 `'1970-01-01T00:00:00'` 於預設之 `Asia/Taipei` 早於下限，`'1970-01-01T08:00:00'` 恰為下限)。下限以後之值，行為不變。
    - `downloadData`、`downloadFunding`、`downloadMetrics` 之 `timeStart`、`timeEnd`：早於下限者於任何請求前拒絕。`downloadData` 之訊息為 `invalid timeStart`、`invalid timeEnd`；它原接受之其他寫法(例如 `'2023/11/14'`、`'Nov 14 2023'`)照舊，惟須帶四位數年份(`'1/2/20'` 之類兩位年份或無年份者拒絕；毫秒字串如 `'1700000000000'` 原被解為 1699 年，亦拒絕)。`downloadFunding`、`downloadMetrics` 之訊息由 `... YYYY-MM-DDTHH:mm:ss from the year 0100` 改為 `invalid timeStart: must be a time string YYYY-MM-DDTHH:mm:ss not earlier than 1970-01-01T00:00:00Z`(`timeEnd` 同)。
    - 資金費率與 metrics 函數之 `opt.dayStart`(`saveFunding`、`syncFunding`、`aggregateFunding`、`saveMetrics`、`syncMetrics`、`aggregateMetrics`)：其 00:00 依 `timeZone` 早於下限者，於任何請求、建夾、寫檔前拒絕。`dayStart` 無效之訊息一律由 `invalid opt.dayStart: must be a date string YYYY-MM-DD` 改為 `invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z`。
    - K 線函數之 `opt.dayStart`(`saveData`、`syncData`、`getIntervalPlan`)：此版依其對無效 `dayStart` 之既有處置改用預設 `'2020-01-01'`(含合併資料夾名中之 `_d20200101`)；後續版本改為拒絕，見下方〈Main entry renamed, stricter validation, atomic writes〉。
    - 盤點：確認傳入之 `dayStart`、`timeStart`、`timeEnd` 皆在 1970 年以後；時區在 UTC 以東(含預設之 `Asia/Taipei`)者，`dayStart` 最早為 `'1970-01-02'`。
- **Main entry renamed, stricter validation, atomic writes** (relative to the previous release; for valid inputs the requests, the file names, contents and modification times, the events and the return values are unchanged on a host without daylight saving time; a daylight-saving host now produces the same segment boundaries as any other host):
    - **Rename (breaking, no alias)**: the main entry file and factory were misspelt `WDwdataBinace` (missing `n`). They are now `src/WDwdataBinance.mjs` and `WDwdataBinance()` (the default export). The old spelling is gone: change `import WDwdataBinace from 'w-dwdata-binance/src/WDwdataBinace.mjs'` to `import WDwdataBinance from 'w-dwdata-binance/src/WDwdataBinance.mjs'`; for `import X from 'w-dwdata-binance'` only a local name that spelt it the old way needs changing. The deep imports `src/saveData.mjs` and `src/intervals.mjs` keep every export name.
    - **Values that decide the data scope or the write target are rejected when given and invalid** (before any request, folder creation or file write; message `invalid <name>: must be <description>`, never echoing the value). `undefined` and `null` still mean "not given". The following were silently replaced by a default, rolled over, or failed late:
        - `dayStart` of `saveData`, `syncData`, `getIntervalPlan`: a non-string, a date that does not exist (`'2024-02-30'`), or one before 1970 now rejects (was: the default `'2020-01-01'` was used silently, so the data started years earlier than asked).
        - `timeStart`, `timeEnd` of `downloadData`: a date or time that does not exist (`'2024-02-30T00:00:00'`) now rejects `invalid timeStart` / `invalid timeEnd` (was: rolled to 03-01). Other spellings the date library accepted (`'2023/11/14'`, `'Nov 14 2023'`) are unchanged.
        - `timeZone` of `downloadData` and `checkDataComplete` (was: a non-string or an empty string became `'Asia/Taipei'`) and `interval` of `syncData` (was: a non-string became `'1m'`) reject like `saveData` already does.
        - `opt.fdData` consisting only of white space rejects (was: a folder named with spaces); `fdData` pointing to an existing file, or a folder that cannot be created, rejects `failed to create the data folder` (fixed message, no path) before any request.
        - `useDryRun` of `saveData` that is not a boolean now rejects `invalid opt.useDryRun: must be a boolean` (was: replaced by `false`, so a caller who believed it was a dry run downloaded and wrote files).
        - `timeZone` of `checkDataComplete` that is not a name this runtime recognises now rejects at once (was: failed later inside the date library).
        - `checkDataComplete` `dataNum`, `dataSec`: message is now `invalid opt.dataNum: must be a positive integer` (and `dataSec`); numeric strings are accepted and converted.
        - `aggregateFunding`, `aggregateMetrics`: `records[i].timeMs` must be an integer millisecond timestamp from -62167219200000 to 253402300799999 (message `invalid records[<i>].timeMs: must be an integer millisecond timestamp from -62167219200000 to 253402300799999`; was `must be a safe integer`, which let values the date library cannot represent through).
    - **Run-time parameters keep taking the default when invalid**, with one correction: `timeGrace` and `timeBudget` must be integers from 0 to 2147483647 (numeric strings are converted); `Infinity`, a value above the limit, a fraction, a negative number, `NaN`, `'0x10'` and non-numeric strings take the default (these two keys used to accept `Infinity`, `'0x10'` as 16 and values above the limit; `timeGrace: Infinity` could never be satisfied and made every segment re-download on every run). `retryTimes`, `timeRetry`, `timeRetryMax`, `timeRequest`, `netFailTimes`, `timeSyncInterval`, `useShowLog` are unchanged.
    - **A failed write is no longer reported as success.** A segment file that cannot be written makes `saveData` reject with the fixed message `failed to write the segment file` (`failed to set the modification time of the segment file` when only the modification time could not be set); an aggregated segment file likewise with `failed to write the aggregated segment file` and `failed to set the modification time of the aggregated segment file` — no path in the message, the system error code on `err.code`. The other segments are still processed, the gap records are updated, and segments already written are kept; the next call fills the rest. Previously the failure was only logged and the call resolved.
    - **Atomic writes**: segment files, aggregated segment files, month files and the gap record are written to a same-folder temporary file and renamed (wsemi `fsWriteTextAtomic`; busy files are retried with a short synchronous wait), so a process that ends in the middle never leaves a half-written file; file names and contents are unchanged. A leftover temporary file is named `<target>.<pid>-<time>-<random>.tmp` (the gap record's old `_gaps.json.<pid>.tmp` is no longer used) and is never read as a segment.
    - **Folders behind a link are folders**: a data folder that is a directory link (junction or symbolic link) is now recognised, so the data in it is no longer treated as missing and downloaded again on every run.
    - **Daylight-saving hosts**: segment ends are computed on the time string with wsemi `addHour` / `addSecond` instead of the host's local time zone, so a host in a daylight-saving zone no longer shifts the end of a segment by one hour on the switch day.
    - **Garbage rows**: a response row that is not a full row (for example `[[]]`) is treated as an invalid response (retried, nothing written) instead of writing a row of empty columns.
    - **Repeated `run()`** of `syncData`, `syncFunding`, `syncMetrics`: a second call while running is ignored (it used to start a second timer that `stop()` could not stop).
    - Inventory of your calls: `dayStart`, `timeStart`, `timeEnd` pass real calendar dates; `fdData` is a non-blank folder that can be created; code that matched an error message text of the rejections above (`invalid opt.dataNum`, `invalid records[<i>].timeMs`) uses the new text.
- **時間換算與執行主機脫鉤，`Retry-After`、端點與錯誤訊息收嚴**(晚於 1.0.107；主機與 `timeZone` 於資料期間內皆沒有日光節約時間或基準偏移之變動、輸入皆為合法值且沒有失敗時，請求、檔案、console 輸出與回傳皆不變)：
    - **時間之換算只依 `timeZone`**：原經執行主機之本地時間中轉，主機有日光節約時間者，其切換時段之時間標示、分段檔名、月檔之界線與請求起訖可能差 1 小時。例：主機為 `America/New_York`、`timeZone` 為 `Asia/Taipei` 時，`2023-03-11T18:00:00Z` 標為 `03:00:00`(應為 `02:00:00`)；`1m` 於 2023-03-12 之 `02:00` 至 `14:00` 各段之檔名晚 1 小時，`14:00` 與 `15:00` 兩段寫到同一個檔(`20230312150000.csv`)，2023-11-05 之 `02:00` 至 `13:00` 各段之檔名早 1 小時，`01:00` 與 `02:00` 兩段寫到同一個檔(`20231105010000.csv`)；主機為 `Europe/London` 時，`2023-03-26T02:00:00`(`Asia/Taipei`)解為晚 1 小時。現各主機之結果相同。曾以這類主機下載者之處置：
        - K 線：刪除其切換日前後之分段檔後重跑(合併者為基底與合併之兩個資料夾)。
        - 資金費率與 metrics：刪除切換日所在月份起之全部月檔後重跑，或刪除整個 `fundingRate`、`metrics` 資料夾重抓。只刪中間之月檔不會補回(`saveFunding`、`saveMetrics` 自剩餘之末筆往後續抓)。未刪除者不會報錯：讀取時只核對各月檔首末兩列之時間字串，中間各列之 `time` 有誤仍照回，續抓亦不修正(`timeMs` 皆正確)。
    - **秋季重複之一小時恆取較早者**(`timeZone` 有日光節約時間者)：該小時內之時間字串原以該時區於執行當下之偏移解讀，該偏移不小於第一次出現之偏移者取較早者，否則取較晚者(多數有日光節約時間之時區即夏季取較早、冬季取較晚)，同一呼叫於夏季與冬季執行之結果因此可能差 1 小時。現恆取較早者；例：`America/New_York` 之 `2023-11-05T01:30:00` 恆為 `2023-11-05T05:30:00Z`。`Asia/Taipei`(1980 年以後)與固定偏移之時區不受影響。
    - **直接下載於日光節約切換日之分段不缺、不重複**(`timeZone` 有日光節約時間者)：分段終點原由時間字串換算，切換處因此可能缺一小時(例：`America/New_York` 之 `1m` 於秋季只取得重複之一小時之其中一次)、與下一段重複一小時(例：`Europe/Berlin` 之 `3m` 於春季)，或因筆數不符而每次重抓。現各段為「本段起點至下一段起點」，應有筆數依實際長度計。既有之分段檔筆數與新算法不符者，於下次執行時自動重抓；`America/New_York` 之 `1m` 等整段為重複之一小時者亦然。`Asia/Taipei` 與固定偏移之時區不受影響。
    - **`Retry-After` 依標準文法判讀**：非負整數秒與 HTTP 日期之三種標準寫法以外者(例：`-5`、`1.5`、`abc 5`、`2026-12-24T00:00:07Z`、日期不存在之 `Fri, 30 Feb 2031 00:00:00 GMT`)視為未給，依 `timeRetry` 退避。原以寬鬆之日期解析，`-5` 等被當成過去之日期而立即重試，不存在之日期被進位至他日而停止本次執行；未標示時區之 `Sun Nov  6 08:49:37 1994` 寫法原依主機時區解讀，現依標準為 UTC。
    - **資金費率與 metrics 函數之 `endpoint` 須為完整之網址**(`downloadFunding`、`saveFunding`、`syncFunding`、`downloadMetrics`、`saveMetrics`、`syncMetrics`)：`'http:host/path'`、`'http:///host/path'`、前後或中間含空白、Tab、換行者，於任何請求、建夾前拒絕 `invalid endpoint: must be an http or https URL`(訊息不變)；原經網址解析器自行改寫後送出。K 線函數之 `endpoint` 不變。
    - **錯誤訊息不再印出整個錯誤物件**：下列訊息改為固定前綴加錯誤之類別與代碼，不含原始訊息、堆疊與本機路徑。以 console 文字判讀錯誤者請依下列格式調整。
        - `syncData`、`syncFunding`、`syncMetrics` 某一輪失敗：`can not sync k-data for symbol[BTCUSDT] (Error ENOTDIR)`(`funding-data`、`metrics-data` 同)。
        - `downloadData` 之回應無法解析：`can not get k-data for symbol[BTCUSDT] (Error)`。
        - 分段檔、缺根紀錄檔與月檔寫入失敗：`can not save file BTC/price/1hr/20260801000000.csv (Error EBUSY)`、`can not save file BTC/price/1hr/_gaps.json (Error EBUSY)`、`can not save file BTC/funding/fundingRate/20260801000000.csv (Error EBUSY)`；月檔刪除失敗：`can not remove file ...`(同格式)。檔案以 `<name>/<type>/<資料夾>/<檔名>` 表示，不含 `fdData`；分段檔者原為 `can not save file for <name> <type> [<起>] -> [<訖>] ...`。
    - 只影響交易所與本套件不會產生之內容：`downloadData` 之回應以數字字串給時間戳者依其數值換算(原解為錯誤之年份)；月檔名之年份為 0000~0099 者依其字面年份檢查各列(原當成 1900~1999)。
    - `downloadData` 之 `timeStart`、`timeEnd` 年份超出 9999 者拒絕 `invalid timeStart`、`invalid timeEnd`(原照算送出)：例 `'+012023-11-14T00:00:00Z'`；帶時區偏移之寫法以換算為 UTC 後之年份計，例 `'9999-12-31T23:59:59-05:00'`。
    - `timeZone` 有日光節約時間或改過基準偏移者，切換處附近少數時間字串原解為差 1 小時，現為正確之時刻。例：`America/Godthab`(同 `America/Nuuk`)2017 ~ 2023 年春季切換日之 23:00 ~ 23:59、`America/Ojinaga` 2017 ~ 2022 年春季切換日之 03:00 ~ 03:59(兩者為夏季執行時)，`America/Scoresbysund` 2017 ~ 2023 年秋季切換前一日之 23:00 ~ 23:59(冬季執行時)。
- **讀不到狀態時改為失敗**(1.0.109；既有之檔案與資料夾皆可讀取時，請求、檔案、console 輸出與回傳皆不變)：讀取既有之分段檔、合併分段檔、月檔、缺根紀錄檔 `_gaps.json` 與月檔之資料夾時，遇「不存在」以外之錯誤(無權限、檔案被占用、開檔數過多等)，現以固定訊息失敗(不含路徑，系統錯誤碼在 `err.code`)，讀不到之檔不動，恢復可讀後之下一次執行自行補做。原多當成檔案不存在或不合格，因此以較少之資料覆寫、刪除既有之檔；其餘則拋出含本機路徑之系統錯誤。檔案確實不存在、內容不合格者之處置不變。訊息：取不到檔案之狀態為 `failed to read the state of a data file`、讀不到內容為 `failed to read a data file`、列舉不到月檔之資料夾為 `failed to read the data folder`、紀錄檔為 `failed to read the gap record file`。
    - `saveData`(以 reject 表示；`syncData` 於該輪印一行，下一輪再執行)：
        - 讀不到紀錄檔：於任何請求之前失敗(原當成沒有紀錄，缺根之累計自第 1 次重來，或刪除紀錄檔)。
        - 判定舊分段是否須下載時讀不到該分段檔：該次呼叫失敗，不請求也不覆寫該段(原整段重抓覆寫)。分段由新到舊處理，故較新之分段(至少含最新分段)此時已請求並寫成，照舊保留；更舊之分段與本次之缺根紀錄留待下一次。
        - 更新缺根紀錄時讀不到某分段檔：印 `can not read file <name>/<type>/<資料夾>/<檔名> (<錯誤類別與代碼>)`，該段之紀錄本次不更新(原把該段既有之各根登錄為缺根)，其餘分段照常，全部處理完後以首個錯誤失敗。
        - 合併時讀不到基底分段檔或既有之合併分段檔：失敗而不重寫該合併分段檔(原以缺該段之各根重寫)；已寫成之檔照舊保留。
        - 紀錄須清空而讀不到 `_gaps.json` 之狀態：印 `can not save file .../_gaps.json (...)`，該檔留待下一次寫入時刪除(原不印出、當成已刪除)；不使呼叫失敗(同既有之紀錄檔寫入失敗)。
    - `saveFunding`、`saveMetrics`(以 reject 表示；同步函數同上)：尋找續抓之起點時讀不到月檔或其資料夾，於任何請求之前失敗(原自較舊之末筆或 `dayStart` 重抓)。併入前重讀而讀不到既有之月檔者同寫檔失敗(`failed` 含 `kind: 'saveError'`，不寫該月與其後之月；原以只含新筆之內容覆寫)；刪除不合格月檔前重讀而讀不到者不刪除，印 `can not remove file ...`。
    - `readFunding`、`readMetrics`：讀不到者拋上列訊息(原為 `invalid funding file: ...`、`invalid metrics file: ...`，或含路徑之系統錯誤)。`invalid ... file` 現不含讀不到之情形，仍含三種：內容不合格、該名稱不是一般檔案，以及列舉後讀取前被刪除者(後者再讀一次即可，不必刪除其後之月檔)。
    - `readGaps`：讀不到紀錄檔時拋 `failed to read the gap record file`(原回傳 `[]`)。空陣列現只表示沒有紀錄(資料夾或紀錄檔不存在，或紀錄檔不合格)。
    - 須配合：
        - 直接呼叫 `readGaps` 者須處理拋錯；`saveData`、`saveFunding`、`saveMetrics` 之呼叫端須處理 reject(下一次執行即補做，不需刪檔或清理)。
        - 同一檔案一直讀不到(例如權限設定有誤)者，每次執行皆會失敗，須先排除其原因。
        - 以 `invalid funding file`、`invalid metrics file` 或 console 文字判讀錯誤者，加上本條之訊息。
- **檔案或資料夾種類不合者帶錯誤碼**(晚於 1.0.109；`wsemi` 1.9.128 起；皆能正常讀寫時，請求、檔案、console 輸出與回傳皆不變)：
    - 分段檔、合併分段檔、月檔、缺根紀錄檔之位置為資料夾而寫不進或刪不掉者：`err.code` 為 `EISDIR`，console 訊息之括號內隨之由 `(Error)` 改為 `(Error EISDIR)`，例 `can not save file BTC/price/1hr/20260801000000.csv (Error EISDIR)`。原無代碼。
    - 數據資料夾之位置為一般檔案或懸空連結者：`failed to create the data folder` 之 `err.code` 為 `ENOTDIR`。原無代碼。
    - 數據資料夾之狀態讀不到(例如無權限)者：於任何請求之前以 `failed to create the data folder` 失敗，系統錯誤碼在 `err.code`。原照常往下執行。
    - 須配合：以「沒有 `code`」判讀上列情形，或逐字比對 console 訊息者，改依訊息或代碼判讀。
- **時間字串、回應列、寫檔與路徑之檢查收嚴**(晚於 1.0.111；時間以 `YYYY-MM-DD` 或 `YYYY-MM-DDTHH:mm:ss` 給定且不帶時差、回應之各列合格、檔案皆能正常寫入、既有分段檔無空欄者，請求、檔案(名稱、內容、修改時間)、console 輸出與回傳皆不變；例外為下列「先建資料夾」與「秋季重複之時段」兩項)：
    - `downloadData` 之 `timeStart`、`timeEnd` 帶時差(`Z` 或 `±hh:mm`)者：
        - 改前：換成 UTC 後之時間再當成 `opt.timeZone` 之時間，起訖偏移該時區之時差。例：`'2024-01-01T00:00:00Z'` 配預設之 `Asia/Taipei`，自 2023-12-31T16:00:00Z 起抓，早了 8 小時。
        - 改後：依其時差換算，與 `opt.timeZone` 無關(`opt.timeZone` 只決定輸出之時間字串)。
        - 須配合：原以加減時差遷就者，改給正確之時刻；`opt.timeZone` 為 `'UTC'` 者結果相同。
    - `downloadData` 之 `timeStart`、`timeEnd` 之寫法：
        - 改前：另收 `'2023/11/14'`、`'20231114'`、`'2023-11'`、`'Nov 14 2023'` 等寫法，月名等寫法並依執行主機之時區解讀；無效時之訊息為 `invalid timeStart`。
        - 改後：只收〈[Intervals and day boundary](#intervals-and-day-boundary)〉所列之寫法，其餘於任何請求之前拒絕，訊息為 `invalid timeStart: must be a date or time string YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss[.SSS]] (a time may end with Z or an offset such as +08:00) from 1970-01-01T00:00:00Z to 9999-12-31T23:59:59.999Z`(`timeEnd` 同)。
        - 須配合：改給 `YYYY-MM-DDTHH:mm:ss`；逐字比對舊訊息者改比對起首之 `invalid timeStart`。
    - K 線之 HTTP 2xx 回應含不合格之列(定義見〈[Retry, pending data and missing bars](#retry-pending-data-and-missing-bars)〉之「重試」)者：
        - 改前：不重試；時間欄有誤者整段視為無數據，其餘(例：欄數不足、價格為空)照收而存成有空欄之分段檔，並可能覆寫既有之檔。
        - 改後：整個回應無效，依 `opt.retryTimes` 重試，每次嘗試印一行 `invalid response for symbol[...]`，用盡即為 `invalidResponse`(`downloadData` 回 `undefined`、`saveData` 列入 `failed`)，不寫檔。原印之 `can not get k-data for symbol[...] (<錯誤類別>)` 不再出現，改為 `can not get k-data for symbol[...] kind[invalidResponse] ...`(晚於 1.0.112 起印，見下一項)。
        - 須配合：無；以自製之假伺服器測試者，各列須給足 11 欄。
    - 既有之分段檔有空欄之列、或末列不足 11 欄者(只見於上述舊版存下者或被外部改動者)：
        - 改前：末列有 7 欄以上，且筆數與末根之定稿皆符者，視為完整。
        - 改後：`checkDataComplete` 回 `invalidRow`，`saveData` 重抓該段；重抓失敗時既有之檔不動。
        - 須配合：無；未曾存下此類列者不重抓任何分段。
    - `saveFunding`、`saveMetrics` 先建資料夾：
        - 改前：下載完、有資料要寫時才建資料夾，建不起來者每次執行皆下載後才失敗(`failed` 含 `kind: 'saveError'`)。
        - 改後：於任何請求之前建立，建不起來即以 `failed to create the data folder` reject(系統錯誤碼在 `err.code`；同步函數印於該輪之訊息)；沒有任何資料時亦留下空資料夾。
        - 須配合：以資料夾存在與否判斷有無資料者，改以 `readFunding`、`readMetrics` 之結果或月檔判斷。
    - 分段檔之修改時間(擷取時刻，決定末根是否已定稿)：
        - 改前：檔案就位後才設定，設定失敗者該檔留下而帶較晚之修改時間，日後可能把未收棒之末根當成已定稿。
        - 改後：於暫存檔設好才就位，設定失敗者該段不就位(既有之檔不動)，下次執行重抓；訊息不變(`failed to set the modification time of the segment file`)。
        - 須配合：無。寫檔途中之暫存檔名以 `<分段檔名>.<pid>-` 起首、`.tmp` 結尾(同改前)；行程於寫檔途中結束者可能殘留，不會被當成分段。
    - 秋季重複之時段(`opt.timeZone` 有日光節約時間者)：
        - 改前：以時間字串比較先後，於重複之時段內執行時，未收棒之根之結束時間可能誤留為尚未到之收棒時刻、已收棒者可能誤改為擷取時刻，回撥 2 小時之時區(`Antarctica/Troll`)另可能漏抓最新分段。
        - 改後：以實際時刻比較。
        - 須配合：無。
    - `_gaps.json` 內之時刻(`firstValid`、`lastValid`、`markedAt`)：
        - 改前：執行環境之 `Date` 能解析者皆收(例 `'1'`、不存在之日期)。
        - 改後：須為帶時差之完整時刻(本套件寫出者皆是)，否則整檔視為無紀錄。
        - 須配合：無；手動改過紀錄檔者依原格式填寫。
    - 組成儲存路徑之參數：
        - 改前：`name`、`type`、`folder` 收全為全形空白或不換行空白者；`fdData` 於 Windows 含保留裝置名(如 `'./nul'`)或以點、空白結尾之段者，送出請求或建夾時才失敗。
        - 改後：兩者皆於入口拒絕(先於任何請求、建夾、寫檔)，訊息為 `invalid <名稱>: must be a non-blank string` 或 `invalid <名稱>: must not contain a name that is reserved on Windows or ends with a dot or space`。
        - 須配合：改用一般之資料夾名。
    - `syncData` 之 `opt.timeSyncInterval` 為 1：
        - 改前：處理舊分段之時間上限(間隔之 80%)算成 0 而成為不限，單輪可能長時間占用。
        - 改後：上限至少 1 毫秒；2 以上者不變。
        - 須配合：無。
    - 盤點既有呼叫是否受影響：搜尋 `downloadData(` 之起訖引數，確認皆為上列寫法且帶時差者未另作加減。
- **無效回應之彙整行、時間上限與數值之寫法**(晚於 1.0.112；起訖換算後不晚於 9999 年、回應合格、數值不為科學記號且前後不帶空白者，請求、檔案(名稱、內容、修改時間)、console 輸出與回傳皆不變)：
    - K 線之 HTTP 2xx 回應不合格而重試用盡時之 console 輸出(`downloadData`、`saveData`、`syncData`)：
        - 改前：只有每次嘗試各一行 `invalid response for symbol[...]`，與其後之 `url`、`invalid k-data for symbol[...]` 兩行。
        - 改後：兩者之間另印一行 `can not get k-data for symbol[BTCUSDT] kind[invalidResponse] status[200] code[null] attempts[4]`，與其他失敗之種類、資金費率及 metrics 函數相同。
        - 須配合：無；逐行比對 console 訊息者加上此行。
    - `downloadData` 之 `timeStart`、`timeEnd` 之上限 9999-12-31T23:59:59.999Z：
        - 改前：只檢查帶時差者；不帶時差而 `opt.timeZone` 在 UTC 以西者，換算後晚於上限仍送出請求。例：`'9999-12-31T23:59:59'` 配 `'America/New_York'`。
        - 改後：一律以換算後之時刻檢查，於任何請求之前拒絕(訊息不變)。
        - 須配合：以 9999 年末代表「不限」者，改給帶 `Z` 之 `'9999-12-31T23:59:59Z'` 或較早之時刻。
    - 合併(`opt.aggregateFrom`)之基底含科學記號之數值(如 `1e-7`)者：
        - 改前：該目標根不輸出，列於 `aggregate.missing`(`reason: 'invalidBase'`)。
        - 改後：以十進位精確計算；加總不以科學記號輸出，開高低收照錄原字串。
        - 須配合：無；下一次執行即補上該根。
    - 數值前後帶空白或換行者(如 `' 1.5'`)：
        - 改前：下載時照收；合併時忽略該空白。
        - 改後：下載時整個回應無效(依 `opt.retryTimes` 重試)；合併時該目標根列於 `aggregate.missing`(`reason: 'invalidBase'`)。分段檔各欄以 `, ` 分隔，該一個空白不計。
        - 須配合：以自製之假伺服器或自行改寫分段檔者，數值前後不留空白；既有之基底分段檔有此類值者，刪除該檔後重跑。
- **`opt.fdData` 之相對路徑以呼叫當時之工作目錄為準**(晚於 1.0.113；只影響執行期間呼叫 `process.chdir` 者)：`saveData`、`syncData`、`saveFunding`、`syncFunding`、`saveMetrics`、`syncMetrics`：
    - 改前：同步函數每輪以當時之工作目錄解讀，切換後改寫入新工作目錄下之同名資料夾，並自該處之既有檔案續抓；`saveData` 由合併取得資料者，基底與合併之分段檔亦可能分處兩地。
    - 改後：單次函數以呼叫當時、同步函數以建立當時之工作目錄為準。未給 `fdData` 者(`./data`)同此。
    - 須配合：無；要改存他處者，`stop()` 後以新路徑另建。

## Funding rate history

幣安 USDⓈ-M 永續合約之資金費率歷史(`GET https://fapi.binance.com/fapi/v1/fundingRate`，公開端點，不需 API 金鑰)。回應為物件之陣列 `[{ symbol, fundingTime, fundingRate, markPrice, rateType }]`，不是 K 線：

- 結算之間隔不固定：多數交易對為 8 小時，部分交易對或期間為 4 小時或 1 小時(切換時另有 3 小時等零散之間隔)。
- `fundingTime` 常晚於整點數毫秒。
- `rateType` 為 `'Regular'`，或股利所產生之額外資金費率 `'Special'`。實測 `Special` 之筆晚於 `Regular` 之筆數毫秒至約 1 秒。

故不能以筆數判定是否完整，亦不使用 K 線之缺根紀錄(`_gaps.json`)。本節之函數皆為新增；K 線函數之行為除〈[Breaking changes](#breaking-changes)〉所列者外不變。

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-dwdata-binance/blob/master/g-fundingBTCUSDT.mjs)]
```alias
import WDwdataBinance from 'w-dwdata-binance'

async function test() {

    //wdd
    let wdd = WDwdataBinance()

    //USDⓈ-M永續合約之資金費率歷史
    let endpoint = 'https://fapi.binance.com/fapi/v1/fundingRate'

    //下載一段期間(依opt.timeZone; timeEnd含該秒)
    let rs = await wdd.downloadFunding(endpoint, 'BTCUSDT', '2020-01-01T00:00:00', '2020-01-03T23:59:59', { timeZone: 'UTC' })
    console.log(rs.length, rs[0])
    // => 9 { time: '2020-01-01T00:00:00', timeMs: 1577836800000, rate: -0.00012359, rateText: '-0.00012359', markPrice: null, rateType: 'Regular' }

    //依週期彙整(UTC之日)
    console.log(wdd.aggregateFunding(rs, '1day', { timeZone: 'UTC' })[0])
    // => { time: '2020-01-01T00:00:00', timeMs: 1577836800000, sum: -0.00034406, sumText: '-0.00034406', count: 3 }

    //存至./data/BTC/funding/fundingRate/, 每分鐘自已存之末筆續抓
    let p = wdd.syncFunding('BTC', 'funding', endpoint, 'BTCUSDT', { dayStart: '2020-01-01', useShowLog: true })
    p.run()

}
test()
```

### API

| 函數 | 作用 | 回傳 |
|---|---|---|
| `downloadFunding(endpoint, symbol, timeStart, timeEnd, opt)` | 下載期間內之全部紀錄(自動分頁) | Promise：紀錄之陣列(沒有紀錄為 `[]`)；某頁重試後仍失敗為 `undefined`(不回傳部分結果) |
| `saveFunding(name, type, endpoint, symbol, opt)` | 存成月檔，並自已存之末筆續抓 | Promise：`{ fd, timeFrom, timeLast, added, segments: [{ tag, n, added }], complete }`，未取完時另含 `failed` |
| `syncFunding(name, type, endpoint, symbol, opt)` | 每 `opt.timeSyncInterval` 毫秒呼叫一次 `saveFunding`；前一輪未結束時略過該輪 | `{ run, stop }` |
| `readFunding(fdData, name, type, opt)` | 讀取已存之紀錄(不連網、不寫檔) | 紀錄之陣列；資料夾不存在為 `[]`；月檔不合格時拋 `invalid funding file: <檔名>`；讀不到月檔或資料夾時拋固定訊息(見 Behaviour 之「檔案檢查」) |
| `aggregateFunding(records, interval, opt)` | 依週期彙整：某根之資金費率為結算時刻落在 `[開始, 結束)` 之各筆之和(與筆數) | `[{ time, timeMs, sum, sumText, count }]`，只列有結算之根 |

五者亦掛於 `WDwdataBinance()` 回傳之物件。

**紀錄**：`{ time, timeMs, rate, rateText, markPrice, rateType }`。`time` 為 `opt.timeZone` 之 `YYYY-MM-DDTHH:mm:ss`(毫秒捨去；確切時刻為 `timeMs`)。`rate` 為數值，`rateText` 為交易所之原字串(供十進位精確運算)。`markPrice` 為數值，交易所給空字串(早期之紀錄皆是)或未給時為 `null`。`rateType` 為 `'Regular'`、`'Special'`，未給時為 `null`。

### Arguments

| 引數 | 須為 |
|---|---|
| `endpoint` | 完整之 `http://` 或 `https://` 網址(不含空白與控制字元，不代為去除) |
| `symbol` | 非空字串 |
| `timeStart`、`timeEnd` | `YYYY-MM-DDTHH:mm:ss`、存在之日期與時刻，依 `opt.timeZone` 解讀，不早於 `1970-01-01T00:00:00Z`。`timeEnd` 含至該秒之 `.999`，且不得早於 `timeStart` |
| `name`、`type` | 單一資料夾名(儲存路徑之一段；規則與 K 線函數相同，見〈[Breaking changes](#breaking-changes)〉) |
| `readFunding` 之 `fdData` | 根資料夾路徑：非空字串，不含 NUL，任一段不全為空白；於 Windows 另不得含不帶副檔名之保留裝置名或以點、空白結尾之段，最末段以外之段亦不得含控制字元或 `<>:"\|?*`(可含磁碟代號、分隔字元與 `..`) |
| `interval` | 週期鍵(見〈[Intervals and day boundary](#intervals-and-day-boundary)〉) |
| `records` | 一般物件(原型為 `Object.prototype` 或 `null`)之陣列，各含 `timeMs`(安全整數或數字字串)與 `rateText`(不帶指數之十進位數字字串) |

引數無效、`opt` 不是一般物件、`downloadFunding`、`saveFunding`、`syncFunding` 給了 `opt.proxy`(見〈[HTTP and proxy](#http-and-proxy)〉)，或 `timeZone`、`dayStart`、`fdData`、`aggregateFrom` 無效者，於任何請求、建夾、寫檔**之前**拒絕：`downloadFunding` 與 `saveFunding` 為 reject，`syncFunding`(未啟動計時器)、`readFunding`、`aggregateFunding` 同步拋錯。訊息之格式為 `invalid <名稱>: must ...`，不帶傳入之值。

### Options

`undefined` 與 `null` 視為未給。整數類之選項亦接受數字字串。

| 選項 | 預設 | 適用 | 意義 | 給了而無效 |
|---|---|---|---|---|
| `timeZone` | `'Asia/Taipei'` | 五者 | 時間字串、月檔之分月、各根之界線 | 拒絕(決定資料口徑) |
| `dayStart` | `'2020-01-01'` | `saveFunding`、`syncFunding`、`aggregateFunding` | `saveFunding`：首次下載之起始日(`YYYY-MM-DD`，其 00:00 不早於 `1970-01-01T00:00:00Z`)；`aggregateFunding`：檢查時區偏移之期間起始日 | 拒絕(決定資料口徑) |
| `fdData` | `'./data'` | `saveFunding`、`syncFunding` | 儲存之根資料夾(規則同 `readFunding` 之 `fdData`) | 拒絕(決定寫入位置) |
| `aggregateFrom` | `'auto'` | `aggregateFunding` | 同 K 線(`getIntervalPlan`) | 拒絕(決定資料口徑) |
| `limit` | 1000 | `downloadFunding`、`saveFunding`、`syncFunding` | 每頁筆數，整數 2 ~ 1000 | 改用預設 |
| `timeRequestGap` | 3500 | 同上 | 前一次請求結束至下一次送出之最少毫秒數(0 ~ 2147483647；0 為不排隊) | 改用預設 |
| `retryTimes` | 3 | 同上 | 每個請求之重試次數 | 改用預設 |
| `timeRetry` | 1000 | 同上 | 退避之基數(毫秒；預設等 1、3、9 秒) | 改用預設 |
| `timeRetryMax` | 60000 | 同上 | 單次等待之上限；`Retry-After` 超過者停止本次執行 | 改用預設 |
| `timeRequest` | 30000 | 同上 | 單一請求之逾時(毫秒) | 改用預設 |
| `timeSyncInterval` | 60000 | `syncFunding` | 各輪之間隔毫秒數(1 ~ 2147483647) | 改用預設 |
| `useShowLog` | `false` | `downloadFunding`、`saveFunding`、`syncFunding` | 印出進度 | 改用預設 |
| `debug` | `false` | 同上 | 上列標「改用預設」之選項被預設取代時輸出警告(不印傳入之值) | 非恰為 `true` 即不警告 |
| `funLog` | `console.warn` | 同上，搭配 `debug` | 接收上述警告 | `console.warn` |

### Behaviour

- **分頁**：每頁送 `{ symbol, startTime, endTime, limit }`。`startTime` 至少為 1(交易所把 0 當成未給而回最新之紀錄)。下一頁自末筆之 `fundingTime` 起(含，同一時刻之第二筆不會遺漏)，已收到之紀錄(時刻與 `rateType` 皆同)略過。某頁不足 `limit` 筆即結束下載。
- **不合格之回應與重試**：HTTP 2xx 而內容不合格(不是陣列、欄位型別錯誤、時刻倒退或超出請求之起訖、兩筆之時刻與 `rateType` 皆同、筆數超過 `limit`；例如 `limit` 超過 1000 時交易所以 HTTP 200 回錯誤物件)為 `invalidResponse`：重試，每次嘗試各印一行 `invalid funding response for symbol[...]`。重試、逾時、418、429、403 之處置同 K 線(見〈[Retry, pending data and missing bars](#retry-pending-data-and-missing-bars)〉)。第一個失敗之頁即停止本次執行，並印 `can not get funding-data for symbol[...] kind[...] status[...] code[...] attempts[...] page[...]`。
- **頻率限額**：官方文件([Get Funding Rate History](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History)，2026-11-30 讀)載「When `limit` ≤ 200: share 500/5min/IP rate limit with `GET /fapi/v1/fundingInfo`」與「When `limit` > 200: 100/5min/IP rate limit」。同一行程之全部資金費率請求(含重試與同時進行之各次呼叫)排隊逐一送出，每次距前一次請求結束至少 `timeRequestGap` 毫秒(K 線之 100 毫秒等待不套用)。預設 `limit` 1000 配 3500 毫秒，每 5 分鐘至多約 86 次。`limit` ≤ 200 者可用 700 毫秒(每 5 分鐘約 428 次，與 `fundingInfo` 共用)。同一行程之多個交易對共用此佇列(例：30 個交易對以預設值每輪約 105 秒)。同一 IP 之多個行程須自行控制頻率。
- **檔案**：`saveFunding` 寫至 `<fdData>/<name>/<type>/fundingRate/`，每月一檔(月起於 `timeZone` 之 1 日 00:00)，檔名 `YYYYMM01000000.csv`，每筆一列：`time, timeMs, rate, markPrice, rateType`(以 `, ` 分隔；費率與標記價格為交易所之原字串；沒有值者為空欄)。`fundingRate` 不是週期鍵，故即使 `type` 相同亦不與 K 線共用資料夾。檔案以寫暫存檔再改名之方式寫入。資料夾於任何請求之前建立(沒有任何筆時亦留下空資料夾)，建不起來即以 `failed to create the data folder` 拒絕。
- **續抓**：下載自最新之合格月檔之末筆時刻起(含)，沒有合格之月檔時自 `dayStart` 之 00:00 起，至現在。新紀錄併入所屬月份之檔，該檔於寫入前再讀一次，只加其中所沒有之紀錄；沒有新紀錄之月份不重寫。某頁失敗時，已收到之各頁照存(自起點起連續)，`complete` 為 `false`，`failed` 為 `[{ ts, te, kind, httpStatus, code, attempts, page }]`，下次執行續抓。寫某月失敗時不寫其後之月份(`kind: 'saveError'`)，故不會跳過月份。
- **檔案檢查**：每列五個格式正確之欄、時刻不倒退且在該月之內(相同之時刻僅限 `rateType` 不同)、首末列之時間字串與 `timeZone` 相符、至多 8 MiB。比最新合格月檔新之不合格檔重抓覆寫；取完且至少收到一筆之執行後，整月在請求起點之後而沒有收到任何紀錄之不合格月檔會刪除。較舊之不合格檔 `saveFunding` 不處理，`readFunding` 讀到即拋錯(刪除該檔及其後之全部月檔，再執行 `saveFunding`)。變更 `timeZone` 後既有之檔皆不合格：資料自 `dayStart` 重新下載並覆寫之，起點之前之月份保留原樣——建議改用新的 `fdData`。讀不到(無權限、被占用等)與不合格分開：`saveFunding` 於任何請求之前 reject、`readFunding` 拋錯，訊息為 `failed to read the state of a data file`、`failed to read a data file` 或 `failed to read the data folder`(系統錯誤碼在 `err.code`)，各月檔不動。
- **重置**：刪除該資料夾(下次執行自 `dayStart` 起)，或刪除自某月起之全部月檔(下次執行自剩下者續抓)。
- **彙整**：各根之界線同以相同之 `interval`、`timeZone`、`aggregateFrom`、`dayStart` 所存之 K 線(見 `getIntervalPlan`)：直接下載之週期用交易所之 UTC 格線(`1week` 開於週一 00:00 UTC)，合併者用 `timeZone`(固定偏移)之界線。`time` 與 K 線檔之第一欄相同。和以 `rateText` 做十進位精確運算。`Regular` 與 `Special` 之紀錄皆計入；只要其中一種者請先依 `rateType` 篩選。沒有結算之根不列。

### Known limitations

- 續抓只往後：交易所事後增補或改寫早於已存末筆之紀錄不會被偵測，只刪中間之月檔也不會補回。
- 請求之頻率控制只在單一行程內有效。
- `downloadFunding` 任一頁失敗即回 `undefined`；要保留部分結果者請用 `saveFunding`。
- 不同行程同時對同一資料夾呼叫 `saveFunding` 彼此不上鎖。
- 不使用公開之歷史檔案庫(`data.binance.vision`；其資料沒有標記價格)。
- 對公開端點之連網核對不在 `npm test` 內；請執行 `node test/tools/liveFunding.mjs`。

## Futures metrics history

幣安 USDⓈ-M 合約之 metrics 歷史，取自公開資料檔(`https://data.binance.vision/data/futures/um/daily/metrics/<SYMBOL>/<SYMBOL>-metrics-<YYYY-MM-DD>.zip`，不需 API 金鑰)。每 UTC 日一個 zip，內含一個 CSV，每 5 分鐘一列快照：

| 交易所之欄 | 回傳之鍵 | 對照(2026-11-30 00:00 UTC 之 BTCUSDT 與公開 REST 端點逐值比對) |
|---|---|---|
| `create_time` | `timeMs`、`time` | 快照時刻(UTC，秒) |
| `sum_open_interest` | `sumOpenInterest` | 同 `/futures/data/openInterestHist` 之 `sumOpenInterest`(數值相同，小數位數不同) |
| `sum_open_interest_value` | `sumOpenInterestValue` | 同上之 `sumOpenInterestValue`(數值相同，小數位數不同) |
| `count_toptrader_long_short_ratio` | `countToptraderLongShortRatio` | 近於 `/futures/data/topLongShortAccountRatio` 之 `longShortRatio`(3.74084999 對 3.7416，不相同) |
| `sum_toptrader_long_short_ratio` | `sumToptraderLongShortRatio` | 近於 `/futures/data/topLongShortPositionRatio` 之 `longShortRatio`(2.08986300 對 2.0899) |
| `count_long_short_ratio` | `countLongShortRatio` | 近於 `/futures/data/globalLongShortAccountRatio` 之 `longShortRatio`(3.25393239 對 3.2535，不相同) |
| `sum_taker_long_short_vol_ratio` | `sumTakerLongShortVolRatio` | 同 `/futures/data/takerlongshortRatio` 時刻為 `create_time` 前 5 分鐘者之 `buySellRatio`，即 5 分 K 線 `[create_time−5分, create_time)` 之主動買量與賣量之比 |

公開資料檔之實況(2026-12-02 讀取 BTCUSDT 2020-09-01 ~ 2026-07-31 之 2,160 檔、ETHUSDT 2021-12-01 ~ 2026-07-31 之 1,704 檔，與 2026-11 之數檔)：

- 表頭皆同上；數值欄之空值寫為 `""` 或空欄(大戶之兩欄於 2021-12-31 ~ 2022-12-13 之間有 315 日整日皆空，兩交易對相同)；`0` 寫為 `0E-8`(交易所以 Java 之 BigDecimal 輸出)；小數位數 1 ~ 16 位不一。
- BTCUSDT 2020-09-01 ~ 2021-05-21 之 263 檔有重複列(多數每列兩次，內容相同)；2024-03-04 以後約 600 檔之列未依時刻排列；部分日缺列(一日缺 1 ~ 162 列不等)。
- 某日無檔時回 HTTP 404：上市前(BTCUSDT 之檔始於 2020-09-01，ETHUSDT 始於 2021-12-01)，或當日之檔尚未發布(2026-11-30 之檔於 2026-12-01 07:20 UTC 發布)。另無月檔(`monthly/metrics`)。

本節之函數皆為新增；K線與資金費率函數之行為不變。

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-dwdata-binance/blob/master/g-metricsBTCUSDT.mjs)]
```alias
import WDwdataBinance from 'w-dwdata-binance'

async function test() {

    //wdd
    let wdd = WDwdataBinance()

    //USDⓈ-M合約之metrics歷史(公開資料檔之日檔所在之資料夾)
    let endpoint = 'https://data.binance.vision/data/futures/um/daily/metrics'

    //下載一段期間(依opt.timeZone; timeEnd含該秒; 逐UTC日各一個請求)
    let rs = await wdd.downloadMetrics(endpoint, 'BTCUSDT', '2024-01-01T00:00:00', '2024-01-01T23:59:59', { timeZone: 'UTC' })
    console.log(rs.length, rs[0])
    // => 288 { time: '2024-01-01T00:00:00', timeMs: 1704067200000, sumOpenInterest: 74006.266, sumOpenInterestValue: 3131493738.8974, countToptraderLongShortRatio: 1.3682031, sumToptraderLongShortRatio: 1.253668, countLongShortRatio: 1.50710938, sumTakerLongShortVolRatio: 1.31174499 }

    //依週期彙整(UTC之1小時; 各欄為根內最晚之快照)
    console.log(wdd.aggregateMetrics(rs, '1hr', { timeZone: 'UTC' })[0])
    // => { time: '2024-01-01T00:00:00', timeMs: 1704067200000, count: 12, timeLastMs: 1704070500000, sumOpenInterest: 73695.732, sumOpenInterestValue: 3131503297.618697, countToptraderLongShortRatio: 1.33857595, sumToptraderLongShortRatio: 1.26066648, countLongShortRatio: 1.47345593, sumTakerLongShortVolRatio: 1.30374857 }

    //存至./data/BTC/metrics/metrics/, 每小時自已存之末筆續抓(交易所每日發布前一日之檔一次)
    let p = wdd.syncMetrics('BTC', 'metrics', endpoint, 'BTCUSDT', { dayStart: '2020-09-01', timeSyncInterval: 3600000, useShowLog: true })
    p.run()

}
test()
```

### API

| 函數 | 作用 | 回傳 |
|---|---|---|
| `downloadMetrics(endpoint, symbol, timeStart, timeEnd, opt)` | 下載期間內之全部快照(逐 UTC 日各一個請求) | Promise：紀錄之陣列(沒有紀錄為 `[]`)；某日重試後仍失敗為 `undefined`(不回傳部分結果) |
| `saveMetrics(name, type, endpoint, symbol, opt)` | 存成月檔，並自已存之末筆續抓 | Promise：`{ fd, timeFrom, timeLast, added, segments: [{ tag, n, added }], complete }`，有無檔之日時另含 `missingDays`，未取完時另含 `failed` |
| `syncMetrics(name, type, endpoint, symbol, opt)` | 每 `opt.timeSyncInterval` 毫秒呼叫一次 `saveMetrics`；前一輪未結束時略過該輪 | `{ run, stop }` |
| `readMetrics(fdData, name, type, opt)` | 讀取已存之快照(不連網、不寫檔) | 紀錄之陣列；資料夾不存在為 `[]`；月檔不合格時拋 `invalid metrics file: <檔名>`；讀不到月檔或資料夾時拋固定訊息(同 `readFunding`) |
| `aggregateMetrics(records, interval, opt)` | 依週期彙整：某根之各欄為 `create_time` 落在 `[開始, 結束)` 而該欄有值之快照中最晚者 | `[{ time, timeMs, count, timeLastMs, <六欄> }]`，只列有快照之根 |

五者亦掛於 `WDwdataBinance()` 回傳之物件。

**紀錄**：`{ time, timeMs, sumOpenInterest, sumOpenInterestValue, countToptraderLongShortRatio, sumToptraderLongShortRatio, countLongShortRatio, sumTakerLongShortVolRatio }`。`time` 為 `opt.timeZone` 之 `YYYY-MM-DDTHH:mm:ss`。六欄為數值，交易所之空值為 `null`(`0E-8` 為 `0`)；交易所之原字串存於月檔。

### Arguments

| 引數 | 須為 |
|---|---|
| `endpoint` | 完整之 `http://` 或 `https://` 網址(不含空白與控制字元，不代為去除)：日檔所在之資料夾(其下為 `<symbol>/<symbol>-metrics-<YYYY-MM-DD>.zip`；路徑末尾之 `/` 可有可無；查詢字串照送，`#` 以後不送) |
| `symbol` | 單一資料夾名(組成網址之一段；規則同 `name`；以 `encodeURIComponent` 編碼)；大小寫須同交易所(資料檔之路徑分大小寫) |
| `timeStart`、`timeEnd` | 同資金費率 |
| `name`、`type` | 單一資料夾名(同資金費率) |
| `readMetrics` 之 `fdData` | 根資料夾路徑(規則同資金費率) |
| `interval` | 週期鍵(見〈[Intervals and day boundary](#intervals-and-day-boundary)〉) |
| `records` | 一般物件之陣列，各含 `timeMs`(安全整數或數字字串；各筆相異)，六欄為有限數或 `undefined`、`null`(無值) |

引數無效、`opt` 不是一般物件、`downloadMetrics`、`saveMetrics`、`syncMetrics` 給了 `opt.proxy`，或 `timeZone`、`dayStart`、`fdData`、`aggregateFrom` 無效者，於任何請求、建夾、寫檔**之前**拒絕(訊息與時機同資金費率)。

### Options

同資金費率之選項(`timeZone`、`dayStart`、`fdData`、`aggregateFrom`、`retryTimes`、`timeRetry`、`timeRetryMax`、`timeRequest`、`timeSyncInterval`、`useShowLog`、`debug`、`funLog`；適用之函數依資金費率之對應者)，差異如下：

| 選項 | 預設 | 適用 | 意義 | 給了而無效 |
|---|---|---|---|---|
| `timeRequestGap` | 100 | `downloadMetrics`、`saveMetrics`、`syncMetrics` | 前一次請求結束至下一次送出之最少毫秒數(0 ~ 2147483647；0 為不排隊) | 改用預設 |
| `limit` | — | 不適用 | 每日一檔，無分頁 | — |

### Behaviour

- **逐日請求**：請求之日為 `timeStart` 所在之 UTC 日至 `timeEnd` 所在之 UTC 日，但不晚於現在之前一個 UTC 日(當日之檔於日後才發布，不請求)；每日一個 `GET`(不另帶查詢參數)；回傳只取時刻在 `[timeStart, timeEnd]` 內者。
- **無檔(HTTP 404)**：該日略過、不重試、不算失敗(`saveMetrics` 列於 `missingDays`)；請求之日皆無檔時印一行 `no metrics file for symbol[...] days[...] from[...] to[...]`(交易對、端點有誤，或尚未發布)。
- **不合格之檔與重試**：HTTP 2xx 而 zip 不合格(非 zip、截斷、CRC 不符、多個項目、加密、解壓後超過 8 MiB)或 CSV 不合格(缺欄、欄數不符、時刻不在該日、交易對不符、數值非十進位、同一時刻之兩列內容不同)為 `invalidResponse`：重試，每次嘗試各印一行 `invalid metrics file for symbol[...] day[...] reason[...]`(`reason` 為 `zip`、`header`、`row`、`time`、`symbol`、`value`、`conflict`)。內容相同之重複列只留一列，各列依時刻排列，表頭之欄序不拘、多餘之欄略過。重試、逾時、418、429、403 之處置同 K 線；第一個失敗之日即停止本次執行，並印 `can not get metrics-data for symbol[...] kind[...] status[...] code[...] attempts[...] day[...]`。
- **頻率**：同一行程之全部 metrics 請求(含重試與同時進行之各次呼叫)排隊逐一送出，每次距前一次請求結束至少 `timeRequestGap` 毫秒；與資金費率之佇列分開(資金費率之 3500 毫秒不套用)。公開資料檔為 CDN 之靜態檔，未見官方之頻率限額。全期(2020-09 起約 2,300 日)之首次下載約 2,300 個請求。
- **檔案**：`saveMetrics` 寫至 `<fdData>/<name>/<type>/metrics/`，每月(`timeZone` 之 1 日 00:00 起)一檔 `YYYYMM01000000.csv`，每列 `time, timeMs, sum_open_interest, sum_open_interest_value, count_toptrader_long_short_ratio, sum_toptrader_long_short_ratio, count_long_short_ratio, sum_taker_long_short_vol_ratio`(以 `, ` 分隔；數值為交易所之原字串，空值為空欄)。`metrics` 不是週期鍵，故不與 K 線、資金費率共用資料夾。以寫暫存檔再改名之方式寫入。資料夾於任何請求之前建立(同資金費率)。
- **續抓**：自最新之合格月檔之末筆時刻起(含；其所在之 UTC 日之檔重新請求)，沒有合格之月檔時自 `dayStart` 之 00:00 起，至現在之前一個 UTC 日。新快照併入所屬月份之檔(寫入前再讀一次，只加其中所沒有之時刻)；沒有新快照之月份不重寫。某日失敗時，其前之各日照存，`complete` 為 `false`，`failed` 為 `[{ ts, te, kind, httpStatus, code, attempts, day }]`(寫檔失敗為 `kind: 'saveError'`、`day: null`，其後之月份不寫)，下次執行續抓。
- **檔案檢查與重置**：同資金費率(每列 8 欄、時刻嚴格遞增且在該月之內、首末列之時間字串與 `timeZone` 相符、至多 8 MiB；比最新合格月檔新之不合格檔重抓覆寫，較舊者 `readMetrics` 讀到即拋錯；讀不到者以相同之固定訊息失敗)。
- **彙整**：各根之界線同以相同之 `interval`、`timeZone`、`aggregateFrom`、`dayStart` 所存之 K 線(與 `aggregateFunding` 同一判定)。各欄取根內該欄有值之快照中時刻最晚者(某欄於根內皆無值為 `null`)；`count` 為根內之快照數，`timeLastMs` 為根內最晚之快照時刻。`create_time` 等於根之結束時刻者屬下一根，故各根之值不含該根結束以後之資訊；最新之根可能未滿(以 `count`、`timeLastMs` 判斷)。

### Known limitations

- 續抓只往後：起點越過之無檔之日(其後之日已取得)不再請求，交易所事後補發者不會補回；交易所事後改寫已存之日檔不會被偵測。
- 已下架或打錯之交易對，每次執行皆自末筆(或 `dayStart`)逐日請求至前一日(皆 404)。
- 不驗證交易所另附之 `.CHECKSUM`(sha256)；以 zip 內之 CRC32 與長度檢查完整性。
- 不使用 REST 端點(`/futures/data/openInterestHist` 等；只有近 30 日，且帳戶多空比與資料檔之值不相同)，故最新之資料約晚 1 日。
- 請求之頻率控制只在單一行程內有效；不同行程同時對同一資料夾呼叫 `saveMetrics` 彼此不上鎖。
- `readMetrics` 一次讀入全部月檔(2020-09 起約 66 萬筆)，不提供期間篩選；需要部分期間者讀入後自行篩選。
- `aggregateMetrics` 只提供「根內最晚有值之快照」一種彙整(狀態量之收盤值)；平均、首筆、高低，以及吃單比依量加權之彙整未提供。
- `saveMetrics` 之首次全期下載，全部日檔之列於取完後才寫入月檔(中途失敗時已取得之日仍照存)。

## Premium index

溢價指數之資料為 K 線之形狀，故以既有之 `downloadData`、`saveData`、`syncData` 取得，不需另外之函數。下列兩個端點皆可：

| 端點 | `symbol` |
|---|---|
| `https://fapi.binance.com/fapi/v1/premiumIndexKlines`(官方文件所載之端點) | `BTCUSDT` |
| `https://www.binance.com/fapi/v1/marketKlines`(見 `g-pBTCUSDT.mjs`) | `pBTCUSDT` |

2026-11-30 實測兩者於 BTCUSDT 之各欄逐位相同：4h 2024-01-01 ~ 01-03(18 根)、1h 2020-01-06 ~ 01-07(48 根)、4h 2019-12-20 ~ 12-27(24 根，首根開於 2019-12-24 00:00 UTC)。

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-dwdata-binance/global.html).
