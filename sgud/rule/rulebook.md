# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

本檔之規則源自使用端之需求(Gitea #183:新增週期鍵與依指定時區之界線合併),規格見`README.md`〈Intervals and day boundary〉與`src/intervals.mjs`、`src/saveData.mjs`之JSDoc;W17~W22源自使用端之需求(Gitea #252:資金費率歷史之下載、落檔與續抓、依週期彙整),規格見`README.md`〈Funding rate history〉與`src/downloadFunding.mjs`、`src/saveFunding.mjs`、`src/syncFunding.mjs`、`src/aggregateFunding.mjs`、`src/fundingCommon.mjs`之JSDoc;參數檢測與診斷輸出依跨套件規格〈輸入參數之檢測機制〉〈診斷輸出與遮罩〉(W22、W26);W27~W33源自使用端之需求(Gitea #270:幣安USDⓈ-M合約之metrics歷史,持倉量與多空比之長歷史,公開資料檔之日檔之下載、落檔與續抓、依週期彙整;W33為主控要求之月檔存檔之單一實作),規格見`README.md`〈Futures metrics history〉與`src/readZip.mjs`、`src/downloadMetrics.mjs`、`src/saveMetrics.mjs`、`src/syncMetrics.mjs`、`src/aggregateMetrics.mjs`、`src/monthStore.mjs`之JSDoc.測試之執行:`npm test`;單檔:`npx mocha --no-parallel test/<檔> --timeout 180000`.

## 分冊索引

2026-12-26 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增規則時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、軸、站點與判準總表、破壞性變更紀錄 | 〈軸〉、〈站點與判準總表〉、〈破壞性變更紀錄〉 |
| `rulebook_kline.md` | 週期表、`aggregateFrom`、合併、時區偏移、訊息、`syncData`、重試與逾時、標註與完整性 | W1～W16 |
| `rulebook_fundmetrics.md` | 資金費率與 metrics 之下載、落檔、彙整、參數檢測,月檔存檔之單一實作 | W17～W22、W27～W33 |
| `rulebook_input.md` | 儲存路徑參數、fetch、opt 與已移除之鍵、網址遮罩、資料夾、寫入原子性、主入口名稱、選項判讀、錯誤印出、讀不到與不存在 | W23～W26、W36、W37、W39、W40、W42、W43 |
| `rulebook_time.md` | 曆法運算與時區轉換之分工、時間下限、存在之日期時刻、時刻與牆鐘字串互轉 | W34、W35、W38、W41 |

## 軸

- **週期鍵**(13):`1m`,`3m`,`5m`,`15m`,`30m`,`1hr`,`2hr`,`4hr`,`6hr`,`8hr`,`12hr`,`1day`,`1week`.既有六鍵=`1m`,`5m`,`15m`,`30m`,`1hr`,`4hr`.
- **取得方式**(`opt.aggregateFrom`):`'auto'`(預設,`undefined`與`null`視為未給)、`'none'`、基底週期鍵.
- **時區偏移**:期間(`dayStart`前1天至現在後366天)內之偏移集合:單一偏移(整點、半點、45分)、多偏移(日光節約或歷史改偏移)、無效(非IANA名、小於30分、非整分鐘).
- **輸出**:直接下載(資料夾`<週期鍵>`)、合併(資料夾`<週期鍵>_tz<±HHMM>_d<dayStart>_from<基底>`,基底`<基底>_tz<±HHMM>_d<dayStart>`).
- **下游可見之差異**:請求(送交易所之週期與區間)、資料夾與檔名、檔案內容與修改時間、回傳值、拋錯訊息與時機.
- **資金費率**(W17~W22):每頁之回應(合格、空頁、恰為`limit`之滿頁、同一時刻之兩種費率種類、不合格之形狀、各HTTP類別與停止)×失敗之頁(首頁、中間之頁)×呼叫之並行(單一、同行程同時多個)×已存之狀態(無、合格、最新月檔不合格、較新之不合格月檔、寫檔失敗、刪除失敗、變更時區、同時進行之另一次呼叫)×時區(台北、UTC、固定偏移字串、半點偏移、日光節約)×結算之間隔(8、4、3、1小時,晚數毫秒;特別資金費率晚3毫秒、晚1秒、同一毫秒)×參數(一般參數、opt本身、資料口徑與寫入目標之opt、執行參數)×無效形態(未給、型別錯、空、NUL、讀取即拋錯).

- **metrics**(W27~W32):日檔之回應(合格、404無檔、非zip、zip之結構與CRC與長度與上限、CSV之表頭與欄數與引號、時刻之格式與日內、交易對、數值(空值""與空欄、0E-8、指數、非有限數)、內容相同之重複列、同時刻而值不同、未排序、缺列、各HTTP類別與停止)×請求之日(起訖所在之UTC日、現在之前一日之上限、日中之區間、未來)×失敗之日(首日、中間之日)×呼叫之並行(單一、同行程同時多個、與資金費率同時)×已存之狀態(無、合格、最新月檔不合格、較新之不合格月檔、較舊之不合格月檔、寫檔失敗、變更時區)×時區(台北、UTC、固定偏移字串、半點偏移、日光節約)×參數(一般參數、opt本身、資料口徑與寫入目標之opt、執行參數)×無效形態(未給、型別錯、空、NUL、讀取即拋錯).

## 規則

本節各條已分冊,所在之檔見〈分冊索引〉.

## 站點與判準總表(盤點)

| 項 | 指令 | 預期 |
|---|---|---|
| 週期表之使用 | `Grep "getIntervals\(" src` | `intervals.mjs`(定義與計畫)、`saveData.mjs`(`saveNative`取表)、`aggregateData.mjs`(取分段長) |
| 取得方式之判定 | `Grep "getIntervalPlan\(" src` | `saveData.mjs`、`syncData.mjs`、`WDwdataBinance.mjs`(匯出) |
| 舊訊息殘留 | `Grep "invalid interval\[" src test` | 0 |
| 對週期表以`in`判定 | `Grep "haskey" src` | 0 |
| 請求之站點 | `Grep "fetch\(" src` | 只在`requestKlines.mjs`(`requestOnce`;K線與資金費率共用;W24) |
| 請求網址之輸出 | `Grep "maskRequestUrl\(" src` 與 `Grep "console\.log\('url'" src` | 定義於`maskRequestUrl.mjs`,呼叫只在`downloadData.mjs`之`url`訊息;`url`訊息之引數皆經它(W26) |
| 第三方HTTP用戶端之殘留 | `Grep "from 'axios'" src test` 與 `package.json`之dependencies | 0 |
| opt本身與opt.proxy之判定 | `Grep "getNetReader\(\|getReader\(" src` | 見W25之站點全集;`Grep "checkOpt\|checkNetOpt\|isPlainObject" src`為0 |
| 重試之等待 | `Grep "timers.sleep\|delay\(" src` | `timers.sleep`只在`requestKlines.mjs`之重試與`downloadFunding.mjs`之`paceRequest`(W18;資金費率與metrics各一佇列);`delay(100)`只在`KLINE_SHAPE.afterOk`(K線之2xx回應後) |
| 回應之形狀 | `Grep "requestRows\(\|KLINE_SHAPE\|isFundingData" src` | `requestRows`定義於`requestKlines.mjs`,呼叫者為`requestKlines`(`KLINE_SHAPE`)、`downloadFunding.mjs`之`fetchFundingRows`與`downloadMetrics.mjs`之`fetchMetricsDays`(`params`為`{}`、`shape.body`為`'buffer'`;W28) |
| 資金費率之資料夾 | `Grep "FUNDING_FOLDER" src` | `saveFunding.mjs`(定義、`saveFunding`、`readFunding`) |
| 資金費率之參數檢測 | `Grep "readRunOpts\(\|readTimeZone\(\|readDayStart\(" src` | `fundingCommon.mjs`(定義)、五個資金費率函數之入口與metrics之`downloadMetrics`、`saveMetrics`、`syncMetrics`、`readMetrics`(`readTimeZone`)及`aggregateFunding.mjs`之`readBarGrid`(`aggregateFunding`、`aggregateMetrics`共用;W32);執行參數只經`readRunOpts`(`rd.int`);`Grep "readStrict\|getIntReader" src`為0 |
| 組成路徑之參數 | `Grep "checkPathName\(\|checkPathRoot\(\|readFdData\(" src` | 見W23之站點全集(六個公開入口與`readFdData`)加metrics之`saveMetrics`、`syncMetrics`(name、type、symbol、opt.fdData)、`readMetrics`(三參數)、`downloadMetrics`(symbol;W32);`Grep "readKlineFdData\|single folder name" src test`為0;舊格式之`invalid name`、`invalid type`為0 |
| 同步間隔之判定 | `Grep "readTimeSyncInterval\(" src` | `opts.mjs`(定義)、`syncData.mjs`、`fundingCommon.mjs`(`syncFunding`與`syncMetrics`用) |
| 刪除檔案之站點 | `Grep "unlinkSync\|fsDeleteFileSafe\(" src` | `unlinkSync`為0;`fsDeleteFileSafe(`在`gaps.mjs`(紀錄檔1;W37)、`monthStore.mjs`(W19與W29之不合格且無筆之月檔1;W33)、`saveData.mjs`(`saveSegment`失敗時清除自己之暫存檔1;W37) |
| 寫檔之站點 | `Grep "fsWriteTextAtomic\(" src` 與 `Grep "writeFileSync\|renameSync\|rmSync" src` | 前者:`saveData.mjs`(分段檔)、`aggregateData.mjs`(合併檔)、`monthStore.mjs`(月檔)、`gaps.mjs`(紀錄檔)各1;後者為0(W37);`utimesSync`只在`saveData.mjs`(`saveSegment`:套在暫存檔,其後才以`fsRenameFileSafe(`就位)與`aggregateData.mjs`(套在最終檔,理由見W37)各1 |
| 資料夾之建立 | `Grep "fsCreateFolder\(" src` | 只在`folders.mjs`(1;W36) |
| 檔案之狀態與內容之讀取 | `Grep "fsIsFile\(\|fsIsFolder\|existsSync\(" src` 與 `Grep "statSync\(\|readFileSync\(\|readdirSync\(" src` | 前者為0;後者只有`fileState.mjs`之`statSync(`與`monthStore.mjs`之`readdirSync(`各1(W43) |
| 時、秒之加減 | `Grep "addHour\(\|addSecond\(" src` 與 `Grep "\.add\(-?[0-9a-z]+, '(hour\|second)'\)" src` | 前者只在`saveData.mjs`(各1);後者只剩`saveData.mjs`之一行註解(W34) |
| 時刻與牆鐘字串之互轉 | `Grep "from 'dayjs" src`、`Grep "ot\.tz\(" src`、`Grep "datems2strTZ\|time2msTZ" src` | 第一項只有`opts.mjs`;第二項只在`opts.mjs`(`isDayStart`);第三項只在`timeZone.mjs`(W41) |
| 時間輸入之判定與換算 | `Grep "isTimeInput\(\|timeInput2ms\(" src` | 定義於`timeZone.mjs`,呼叫只在`downloadData.mjs`(各2;W38) |
| 十進位運算 | `Grep "decimal\.js" src` 與 `Grep "BigInt" src` | 前者只在`aggregateData.mjs`(W5);後者為0 |
| K線數值之判定 | `Grep "isKlineNum\(\|every\(isKlineNum\)" src` 與 `Grep "isenum\(" src` | 前者定義於`klineNum.mjs`,使用於`requestKlines.mjs`之`isKlineRow`(2)與`aggregateData.mjs`(1;W5、W14);後者於K線之路徑只剩`klineNum.mjs`與`isKlineRow`之第7~10欄 |
| `Retry-After`之判讀 | `Grep "retry-after\|parseRetryAfter" src` | `retryAfter.mjs`(定義)、`requestKlines.mjs`之`classifyResult`(W13) |
| 錯誤之印出 | `Grep "getDiagBriefErr\(" src` 與 `Grep "err\.message\|err\.stack\|, err\)" src` | 前者見W42之站點;後者為0 |
| 檔案名稱之印出 | `Grep "nameOf\(" src` | 定義於`folders.mjs`(`let nameOf = (`,不命中);呼叫:`saveData.mjs`2、`monthStore.mjs`2(W42) |
| 主入口拼寫 | `Grep "Binace" src test g-*.mjs toolg package.json` | 0(W39) |
| 紀錄檔之讀寫 | `Grep "openGapStore\|parseGapFile\|_gaps.json\|GAP_FILE" src` | `gaps.mjs`(定義)、`saveData.mjs`(開啟、更新、重置、存檔)、`aggregateData.mjs`(只讀) |
| 舊制每段一檔之殘留 | `Grep "readSidecar\|writeSidecar\|fpGapOf\|listGaps\|\.gaps\.json" src` | 0 |
| 新選項之檢測 | `Grep "readIntOpt" src` 與 `Grep "readFetchOpts\(\|readGapOpts\(" src` | 前者為0(已移除,選項改經`getOptReader`;W40);後者:`requestKlines.mjs`(`readFetchOpts`定義,K線之執行參數,無效改用預設)、`gaps.mjs`(`readGapOpts`定義,`noDataTimes`與`timeNoData`無效即拋)、`saveData.mjs`、`syncData.mjs`、`downloadData.mjs`(`readFetchOpts`) |
| metrics之資料夾與月檔 | `Grep "METRICS_FOLDER\|METRICS_STORE" src` | `saveMetrics.mjs`(定義、`parseMetricsFile`、`saveMetrics`、`readMetrics`) |
| 月檔存檔之單一實作 | `Grep "reMonthFile =\|let writeAtomic\|let mergeMonth\|let scanMonths\|let parseMonthFile\|renameSync" src` | 前五項只在`monthStore.mjs`(W33);`renameSync`為0(W37);`Grep "_STORE = \{" src`:`saveFunding.mjs`之`FUNDING_STORE`、`saveMetrics.mjs`之`METRICS_STORE` |
| zip之解壓 | `Grep "inflateRawSync\|readZipSingle\(" src` | `readZip.mjs`(定義)、`downloadMetrics.mjs`之`parseMetricsZip` |
| 界線之單一判定 | `Grep "readBarGrid\(" src` | `aggregateFunding.mjs`(定義、`aggregateFunding`)、`aggregateMetrics.mjs` |
| 節制之佇列 | `Grep "paceRequest\(" src` | `downloadFunding.mjs`(定義、資金費率)、`downloadMetrics.mjs`(`metricsPace`、`'metrics'`) |

## 破壞性變更紀錄

- 無效回應之彙整行、時間上限與數值之寫法(晚於1.0.112;W5、W14、W38):見README〈Breaking changes〉之「無效回應之彙整行、時間上限與數值之寫法」.起訖換算後不晚於9999年、回應合格、數值不為科學記號且前後不帶空白者之請求、檔案、console、回傳不變.
- 時間字串、回應列、寫檔與路徑之檢查收嚴(晚於1.0.111;W4、W11、W13、W14、W15、W19、W23、W29、W36、W37、W38、W41):見README〈Breaking changes〉之「時間字串、回應列、寫檔與路徑之檢查收嚴」.起訖以ISO形式且不帶時差給定、回應各列合格、檔案皆能寫入者之請求、檔案、console、回傳不變(`parity.mjs`、`parityFunding.mjs`對拍0處差異).`opts.mjs`不再匯出`isExistTime`,`timeZone.mjs`多匯出`isTimeInput`、`timeInput2ms`(皆內部).合併之加總與比較改用`decimal.js`(W5),結果逐字不變.
- 檔案或資料夾種類不合者帶錯誤碼(晚於1.0.109;W36、W37、W42):見README〈Breaking changes〉之「檔案或資料夾種類不合者帶錯誤碼」.皆能正常讀寫者之請求、檔案、console、回傳不變.`src`未改,由wsemi 1.9.128之檔案函數帶入;期望值已依該版改寫,較舊之wsemi下`unit-monthStore` MS4(兩側)、`api-saveDataWrite` SW3、`api-funding` F12、`api-metrics` M9、`api-saveDataGaps` S24與S27b為紅.
- 讀不到狀態時改為失敗(晚於1.0.108;W43、W15、W16、W19、W20、W29、W30、W36):見README〈Breaking changes〉之「讀不到狀態時改為失敗」.既有檔案與資料夾皆可讀取者之請求、檔案、console、回傳不變.`readGaps`、`openGapStore`、`parseGapFile`、`parseMonthFile`、`listMonthTags`由回空值改為拋錯;`folders.mjs`不再匯出`isFolder`(內部).需wsemi 1.9.127以上(`package.json`隨之).
- 時間換算與主機脫鉤、`Retry-After`之文法、資金費率與metrics之端點格式、錯誤之印出(晚於1.0.107;W13、W22、W41、W42):見README〈Breaking changes〉之「時間換算與執行主機脫鉤」.主機與目標時區皆無日光節約且請求與寫檔皆成功者之請求、檔案、console、回傳不變(`parity.mjs`、`parityFunding.mjs`固定時鐘0處差異;前進式時鐘因讀取現在之次數減少而使修改時間與請求迄點差數毫秒).`monthStore.mjs`不再匯出`fmtTime`(內部).
    - 主機有日光節約而以舊版寫出之檔之處置:K線刪除切換日前後之分段檔後重跑;資金費率與metrics刪除切換日所在月份起之全部月檔後重跑(只刪中間月檔不會補回),或刪除整個資料夾重抓.未刪除之月檔仍判為合格(`parseMonthFile`只核對首末兩列之時間字串,逐列核對會使每次讀取多換算全部列),中間各列之`time`有誤照回,續抓不修正.
    - 目標時區秋季重複之一小時恆取較早者:現在為標準時間時之結果改變(W41).
    - `downloadData`之`timeStart`、`timeEnd`年份超出9999者拒絕(W38).
- 日期之判定與曆法運算改用wsemi(第846項,W34;相對1.0.88):需wsemi 1.9.97以上(`addDay`;`package.json`隨之).合法值之行為不變(K線`test/tools/parity.mjs`、資金費率`test/tools/parityFunding.mjs`與一次性之metrics對拍皆0處差異);只影響本套件不會寫出之內容:不存在之日期時刻之分段末列重抓、月檔列使整檔不合格、年份未滿1000之月檔名改依該年月檢查(詳W34、README〈Breaking changes〉之「日期之判定改用 wsemi 之日期函數」一項).
- metrics(Gitea #270,W27~W33;相對1.0.86):只新增函數與匯出(`readZip.mjs`、`downloadMetrics.mjs`、`saveMetrics.mjs`、`syncMetrics.mjs`、`aggregateMetrics.mjs`、`monthStore.mjs`;`WDwdataBinance()`多5個函數;`aggregateFunding.mjs`多匯出`readBarGrid`;`saveFunding.mjs`之既有匯出不變,其月檔函數改自`monthStore.mjs`取得(W33)).既有函數之可省略之參數:`requestRows`之`shape.body`、`requestOnce`之`body`、`paceRequest`之`pace`與`key`、`readRunOpts`之`extraOpts`(未給時行為同前);`buildRequest`於`params`為空物件時不接`?`(既有之呼叫之參數恆非空).K線、資金費率之請求、檔案、console與回傳不變(既有測試全綠;K線以`test/tools/parity.mjs`、資金費率以`test/tools/parityFunding.mjs`對1.0.86之`src`對拍0處差異).建置之`external`與`globals`加`zlib`(`toolg/gDistRollup.mjs`).
- 參數檢測改用wsemi 1.9.91之共用函數(第789項,相對1.0.82;W21、W22、W23、W25):見README〈Breaking changes〉之「參數檢測改用 wsemi 之共用函數」一項——opt本身非一般物件之訊息`must be an object`改`must be a readable object`且改依原型判定(`arguments`物件、模組命名空間物件改為接受);路徑之一段之訊息改`must be a single file or folder name (...)`;資金費率之選項與K線之`opt.proxy`、`opt.fdData`、`opt.timeSyncInterval`只讀自有屬性;`aggregateFunding`之`records`各筆須為一般物件;`opt.debug`時執行參數讀取拋錯亦警告.合法值之行為不變(整數讀取之轉換以16萬案對拍0差異).
- HTTP改用內建fetch、opt收嚴(相對1.0.81;W24、W25):見README〈Breaking changes〉之「HTTP 改用 Node 內建 fetch」一項(分套件進入點`dist`與直接匯入`src/`兩種使用端)——移除`axios`依賴;`opt.proxy`給了即拒(原忽略);`downloadData`、`saveData`、`syncData`、`getIntervalPlan`之`opt`非一般物件即拒(原靜默用預設);`dist`使用端:`User-Agent`、`Accept`改變,`url`訊息由空改為經遮罩之網址(W26),`ERR_NETWORK`改具體代碼;`src`使用端另:環境代理須`NODE_USE_ENV_PROXY=1`或`--use-env-proxy`、其餘標頭預設值、連線與回應之等待上限、轉址次數、保留埠、`url`訊息經遮罩(不帶帳密,自組參數以外之查詢值為`***`;W26).合法值之K線之查詢字串、檔案、console(取得數據者)、回傳不變(`parity.mjs --allow-client-headers`;對`src`與`dist`之墊片皆對拍).
- 資金費率(Gitea #252,W17~W22):只新增函數與匯出(`requestKlines.mjs`匯出`FETCH_OPTS`、`requestRows`、`isKlineData`,`classifyResult`多一個可省略之參數;`aggregateData.mjs`匯出`decSum`;`WDwdataBinance()`多5個函數),既有函數之行為不因新增而改.
- 路徑參數收嚴與同步間隔(同為Gitea #252之版,相對1.0.80;W23、W11):見README〈Breaking changes〉之「路徑參數收嚴與同步間隔」一項——`name`、`type`、`readGaps`之`folder`須為單一資料夾名;`saveData`、`syncData`之`opt.fdData`給了而無效(非字串、空字串、含NUL、讀取拋錯;原非字串與空字串改用`./data`)即拒,`readGaps`之`fdData`含NUL即拒;K線函數該等參數之訊息改為`invalid <名稱>: must ...`;`syncData`之`timeSyncInterval`判定同`syncFunding`(超過2147483647、十六進位、二進位、八進位與遺失精度之字串改用預設).合法值之請求、檔案、console、回傳不變(`test/tools/parity.mjs`).
- 本次(相對1.0.59):見README〈Breaking changes〉——`aggregateFrom`預設一律`'auto'`、不支援之週期鍵之訊息、無效時區之拋錯時機、`syncData`建立時即檢查.
- 重試與缺根之標註(相對1.0.61):見README〈Breaking changes〉之「重試、暫無數據與缺根之標註」一項——請求失敗時之重試與逾時(含公開之`downloadData`)、2xx非陣列之重試與每次各印一行、失敗訊息之格式、418/429/403與連續連線層失敗後停止、有缺根之資料夾之紀錄檔`_gaps.json`(每資料夾一個)與`'pending'`、回傳之`failed`與`gaps`、標註後不再請求、`aggregate.missing`之成因、基底第一段失敗之目標根改為列入、新選項之檢測(`noDataTimes`與`timeNoData`無效即拋,其餘無效改用預設,數字字串轉數值).
