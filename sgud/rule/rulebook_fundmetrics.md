# 規則帳本:資金費率、metrics 與月檔存檔

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

### W17 資金費率之下載(`downloadFunding`;回應之形狀與K線之分類不變)

- 資金費率端點(幣安`GET /fapi/v1/fundingRate`)之回應為物件之陣列,不是K線:結算之間隔不固定(8、4、1小時,切換時另有3小時等)、結算時刻常晚於整點數毫秒,股票類永續另有特別資金費率(`rateType: 'Special'`,股利調整),晚於一般者數毫秒至約1秒——故不以筆數或W14/W15之缺根判定完整.
- 請求之形狀(`src/requestKlines.mjs`):`requestRows(endpoint, params, fo, ctx, hooks, shape)`為共用之重試迴圈,`shape = { isData(data, params), afterOk(), send(request), body }`;`send`選填,給了則**每次請求(含重試)**經它送出(供節制頻率),未給直接送出;`body`選填,`'buffer'`時回應之內容為原始位元組(Buffer;W28之zip),未給同既有(文字經`JSON.parse`);`params`為空物件時網址不另接任何字元(W28以網址指定檔案;K線與資金費率之參數恆非空,行為不變);`requestKlines`=`requestRows`配`KLINE_SHAPE`(`isKlineData`:陣列且各列皆合格,W14;`afterOk`:`delay(100)`;無`send`),非`async`、回傳同一個Promise;`classifyResult(rr, isData = isKlineData)`.**K線之行為逐位不變**(請求、檔案、console、回傳;以`test/tools/parity.mjs`對一般化前之版本對拍,工具先以`--mutate`驗過).
- 資金費率之形狀(`isFundingData`):陣列(含空)、筆數不超過`limit`、各筆合格(`isFundingRow`:一般物件(wsemi`isPlainObj`,不另寫`isPlainRow`);`fundingTime`非負安全整數;`fundingRate`十進位數字字串(不收指數寫法);`markPrice`未給、`null`、空字串或十進位數字字串;`rateType`未給、`null`或英文字母)、`fundingTime`**不遞減且皆在`[startTime, endTime]`內,同一時刻之各筆`rateType`相異**(未給、`null`、空字串視為同一種).不合格者`invalidResponse`而重試,每次各印一行`invalid funding response for symbol[<交易對>]`.
- 分頁(`fetchFundingRows`):每頁送`{ symbol, startTime, endTime, limit }`;`startTime`至少1(交易所把0當成未給而回最近之筆);下一頁之`startTime`=前一頁末筆之`fundingTime`(含,同一時刻之另一費率種類不遺漏),已取得之筆(時刻+費率種類)略過;整頁皆已取得時改自末筆+1(免無窮迴圈);某頁不足`limit`即取完.各頁沿用W13之重試、逾時、分類與停止;任一頁失敗即停止,已取得之各頁回傳於`rows`.
- `downloadFunding`:`timeStart`、`timeEnd`依`opt.timeZone`,`timeEnd`含該秒(+999毫秒),不得早於`timeStart`.回傳`{ time, timeMs, rate, rateText, markPrice, rateType }`之陣列(無資料`[]`;任一頁失敗`undefined`,並印`can not get funding-data for symbol[...] kind[...] status[...] code[...] attempts[...] page[...]`).
- 測試:`unit-funding` U1、U2、U4;`api-funding` F1、F2、F2b、F4~F7;`api-requestKlines` K9、K14;連網之核對`test/tools/liveFunding.mjs`(手動).

### W18 資金費率之頻率與每頁筆數

- 官方限額(2026-11-30讀官方文件Get-Funding-Rate-History):`limit` ≤ 200 為每IP每5分鐘500次(與`GET /fapi/v1/fundingInfo`共用),`limit` > 200 為每IP每5分鐘100次;`limit`預設100、上限1000.
- `paceRequest`(`src/downloadFunding.mjs`):`timeRequestGap`大於0時,行程內全部資金費率請求(含重試、含同時進行之各次呼叫)**排隊逐一送出**,每次送出與前一次請求結束至少相隔`timeRequestGap`(預設3500;每5分鐘至多約86次);等待經`timers.sleep`;時鐘倒退至多等`gap`;0不排隊不等待.K線之`delay(100)`不套用.節制狀態與佇列之鍵為可省略之參數(未給為資金費率之`fundingPace`與`'funding'`);metrics另用`metricsPace`與`'metrics'`(W28),兩者互不等待.
- `limit`:預設1000,**下限2**(同一時刻可有一般與特別各一筆,下限2使其可於同一頁取得、換頁不遺漏),上限1000.
- 同一IP之多個行程須自行錯開(未做跨行程節制).
- 測試:`unit-funding` U3;`api-funding` F1、F3、F3b~F3e.

### W19 資金費率之落檔、續抓與完整性(`saveFunding`;與W15之關係)

- 資料夾`<fdData>/<name>/<type>/fundingRate/`:不是週期鍵、亦非合併之資料夾名,故與K線各資料夾不共用(W8).每月(依`opt.timeZone`)一檔`YYYYMM01000000.csv`,每列`時間字串, 毫秒, 費率, 標記價格, 費率種類`(費率與標記價格為交易所之原字串);原子寫入(`<檔>.<pid>.tmp`再改名);無新筆之月不寫;資料夾於掃描與請求之前建立(W36),無任何筆時留下空資料夾.
- 月檔之檢查(`parseFundingFile`):檔名為月首tag(月01~12)、不超過8MiB、至少1列;每列5欄之格式;毫秒不遞減(同一毫秒之費率種類相異)且皆在該月內;首末列之時間字串與毫秒依`timeZone`相符.
- 續抓:由新到舊找第一個合格之月檔,自其末筆之時刻(含)請求至現在(無者自`dayStart`之00:00起);各筆依月分組,由舊到新逐月併入:**寫入前重讀該月檔**,只加既有者所無之筆(時刻+費率種類),依時刻排序(同時刻既有在前)——同時進行之另一次呼叫已寫入之筆不被刪去.
- 完整性(取代W14/W15):各頁不遞減且在起訖內、首頁自已存之末筆時刻起、下一頁自前頁末筆時刻起、某頁不足`limit`即取完(`complete: true`).任一頁失敗:已取得之頁照存、`complete: false`、`failed: [{ ts, te, kind, httpStatus, code, attempts, page }]`;寫檔失敗:該月及其後之月不寫、`kind: 'saveError'`.
- 不合格之月檔:比合格之最新月檔新者視為不存在(重抓覆寫).刪除只在**本次取完、全部寫成、取得至少1筆(交易所確有回答此交易對)、該月整月在請求起點之後、該月無任何筆、且刪除前重讀仍不合格**時;較舊者不檢查(`readFunding`讀到即拋).變更`timeZone`者既有月檔皆不合格,自`dayStart`重抓覆寫,早於起點之月檔不動.
- 讀不到之月檔(W43)不是不合格:掃描續抓起點時讀不到月檔或其資料夾,`saveFunding`以固定訊息reject,先於任何連網;併入前重讀失敗同寫檔失敗(不寫該月與其後之月);刪除前重讀失敗者不刪.
- **與W15之關係**:不使用`_gaps.json`、無`noDataTimes`/`timeNoData`/`useResetGaps`(資金費率之「沒有」無法與「尚未結算」「間隔改變」區分).手動重置:刪除資料夾,或刪除自某月起之全部月檔.
- 回傳`{ fd, timeFrom, timeLast, added, segments: [{ tag, n, added }], complete }`,未取完時另含`failed`;`timeFrom`為本次請求之起點(含).
- 月檔之檢查流程、續抓之掃描、併入、原子寫入、寫檔失敗與不合格月檔之刪除為`src/monthStore.mjs`之單一實作(W33);`saveFunding.mjs`只定資金費率之格式與識別鍵(`FUNDING_STORE`).
- 測試:`unit-funding` U4~U6;`api-funding` F8~F13、F9b、F9c、F10b、F11b、F11c、F17、F18(建不起資料夾者先於連網失敗).

### W20 `readFunding`、`syncFunding`與掛出

- `readFunding(fdData, name, type, opt)`:只讀月檔之檔名,逐檔`parseFundingFile`,不合格拋`invalid funding file: <tag>.csv`;讀不到月檔或資料夾拋固定訊息(W43);資料夾不存在`[]`;不連網、不寫檔.
- `syncFunding(name, type, endpoint, symbol, opt)`:建立時檢查全部引數與決定資料口徑、寫入目標之opt(無效即拋,未啟動計時器);`timeSyncInterval`之判定同`syncData`(W11);透傳轉換後之數值;前一輪未結束時略過.
- `WDwdataBinance()`另掛`downloadFunding`、`saveFunding`、`syncFunding`、`readFunding`、`aggregateFunding`.
- 測試:`unit-funding` U7、U9;`unit-intervals` I9;`api-funding` F8、F14、F14b、F15、F17.

### W21 依週期彙整(`aggregateFunding`)

- 某根之資金費率 = 結算時刻落在該根`[開始, 結束)`內之各筆(含特別資金費率)之和與筆數;界線同一組`interval`、`opt`之`saveData`之K線(`getIntervalPlan`;直接下載者UTC格線,`1week`加4天錨點;合併者`timeZone`固定偏移之界線,相位同`aggregateData`);`time`同K線分段檔第一欄.和以`rateText`十進位精確加總(`aggregateData`之`decSum`);只列有結算之根.
- 界線之單一判定:`readBarGrid(rd, interval)`(`src/aggregateFunding.mjs`;讀`dayStart`、`timeZone`、`aggregateFrom`後以`getIntervalPlan`取`step`、`phase`、`originOf`),`aggregateFunding`與`aggregateMetrics`(W31)共用,不另寫.
- `records`逐筆檢測並取出轉換後之值(每欄只讀一次):各筆須為一般物件(wsemi`isPlainObj`;陣列、類別實例、`Map`、`Date`、已撤銷之Proxy拒`invalid records[i]: must be an object`,讀欄拋錯拒`must be a readable object`)、`timeMs`為`iseint(timeMs, { use: 'timestamp' })`之整數毫秒時刻(-62167219200000至253402300799999,即年份0000至9999;數字字串轉數值;超出者時間函式庫無法表示,舊版僅檢查安全整數而放行;訊息`invalid records[i].timeMs: must be an integer millisecond timestamp from -62167219200000 to 253402300799999`)、`rateText`十進位數字字串.
- 測試:`unit-funding` U8、U8b;`api-funding` F16(與`saveData`合併之日線逐根對照).

### W22 資金費率函數之參數檢測(依跨套件規格;`src/fundingCommon.mjs`)

- 一般參數無效即拒(async者reject、sync者throw),先於任何連網、建夾、寫檔、啟動計時器:`endpoint`(完整之http或https網址:wsemi`isHttpUrl`;`http:host`、`http:///host`、含空白或控制字元等由URL建構子自行改寫之寫法不收,不代為去除)、`symbol`(非空字串)、`timeStart`/`timeEnd`(`istime`且不早於1970-01-01T00:00:00Z,W35)、`name`/`type`/`readFunding`之`fdData`(組成路徑之參數,依W23)、`interval`、`records`.
- `opt`本身:見W25(`getReader`;拒`invalid opt: must be a readable object`).各函數於入口取一個讀取函數`rd`(wsemi`getOptReader`:只讀一般物件之自有屬性,每鍵只取一次並快取),其後之選項皆經`rd`讀,不另以`opt[key]`或`get`讀.
- 決定資料口徑或寫入目標之opt(`timeZone`、`dayStart`、`aggregateFrom`、`fdData`):`rd.strict`讀取,`undefined`與`null`用預設,給了而無效(含讀取拋錯)拒絕——改用預設會使資料靜默錯置、缺漏或寫到他處.`timeZone`之check為`isestr`(其餘由`getOffsets`)、`dayStart`為`isDayStart`(`src/opts.mjs`:存在之日期且不早於1970-01-01T00:00:00Z,與K線同一判定;訊息`invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z`;W35);`aggregateFrom`之值由`getIntervalPlan`判定(訊息列出全部週期鍵),`rd.strict`只取值並把讀取拋錯轉為`must be one of auto, none or an interval key`;`fdData`見W23.
- 執行參數(`limit`、`timeRequestGap`、`retryTimes`、`timeRetry`、`timeRetryMax`、`timeRequest`、`timeSyncInterval`、`useShowLog`):無效改用預設,經`rd`(`opt.debug`恰為`true`時警告,含讀取拋錯者,出口`opt.funLog`或`console.warn`,不含傳入之值);整數類以`rd.int`讀(iseint判定、數字字串轉數值、`-0`為0;與自寫版之轉換於16萬案逐值相同).`readRunOpts(fn, rd, extraOpts)`之`extraOpts`未給為資金費率之`FUNDING_OPTS`;metrics給`METRICS_OPTS`(只有`timeRequestGap`,預設100;W28);`timeSyncInterval`只在`fn`為`'syncFunding'`或`'syncMetrics'`時讀.
- 訊息`invalid <名稱>: must <規則>`,不帶輸入值;log與拒絕值不含網址(網址可能含帳密或權杖).
- **與K線函數之差異(刻意)**有三項:K線之`endpoint`、`symbol`等必要參數訊息為舊格式(`invalid endpoint`);K線之`endpoint`只檢非空字串(無法送出者歸連線層失敗),不經`isHttpUrl`;K線`downloadData`之`timeStart`、`timeEnd`另收日期、時分、毫秒與帶時差之寫法(W38),且不檢兩者之先後.其餘兩者相同:路徑參數(含`opt.fdData`,W23)、同步間隔(W11)、opt本身與`opt.proxy`(W25),以及`timeZone`非字串與`dayStart`無效即拒、`useShowLog`非布林取預設(W40).
- 盤點:`Grep "isHttpUrl\(" src`只在`fundingCommon.mjs`之`checkEndpoint`.
- 測試:`unit-funding` U3、U3b、U3c、U7b、U8b;`api-metrics` M5b;`api-funding` F7、F7c、F7b、F13b、F13c、F14b.

### W27 metrics之日檔(zip與CSV)之解析(`src/readZip.mjs`、`src/downloadMetrics.mjs`之`parseMetricsZip`、`parseMetricsCsv`)

- 日檔來源:幣安公開資料檔`data.binance.vision/data/futures/um/daily/metrics/<SYMBOL>/<SYMBOL>-metrics-<YYYY-MM-DD>.zip`,每UTC日一個zip、內含一個CSV、每5分鐘一列(`create_time`為UTC之快照時刻).無月檔.
- zip(`readZipSingle`,不依賴第三方套件,以Node內建`zlib.inflateRawSync`解壓):EOCD在檔尾(其後只有其註解)、單一磁碟、恰一個項目、簽章正確、資料區在中央目錄之前、未加密、方式0或8、解壓後之長度不超過上限(`LIMIT_CSV_BYTES` 8MiB;解壓以`maxOutputLength`限制)且等於中央目錄所記、CRC32(自寫之查表,與`zlib.crc32`逐值相同)相同;不合格回`null`(不拋).ZIP64不支援,由上列之範圍與長度之檢查判為不合格(另寫之ZIP64標記之判定為死碼,已刪).項目名稱不檢查(以CSV之交易對與日期檢查).
- CSV:可有BOM、CRLF、檔尾換行;表頭含`create_time`、`symbol`與6個數值欄各恰一次(順序不拘;其餘之欄略過);各列欄數同表頭,雙引號只可包住整欄;`create_time`為`YYYY-MM-DD HH:mm:ss`且往返相同(`Date.parse`會把2024-02-30進位為03-01)並在該日`[00:00, 次日00:00)`內;`symbol`同請求之交易對;數值欄為空(`""`或空欄)或可帶指數之十進位且為有限數(`0E-8`為交易所之0).
- 同一`create_time`之多列:內容皆同者只留一列(BTCUSDT 2020-09-01~2021-05-21之檔多數每列重複兩次);任一欄不同者不合格(`conflict`,無從判定何者為真).各列依時刻遞增輸出(2024-03-04以後約600檔未排序).不要求5分鐘格點與一日288列(交易所之檔有缺列).
- 不合格之原因(固定字串):`zip`、`header`、`row`、`time`、`symbol`、`value`、`conflict`.
- 實證(2026-12-02,一次性):BTCUSDT 2020-09-01~2026-07-31之2,160檔與ETHUSDT 2021-12-01~2026-07-31之1,704檔全數合格,各檔之列數與獨立計數(相異之`create_time`)相同.
- 測試:`unit-metrics` R1~R4.

### W28 metrics之逐日下載(`downloadMetrics`、`fetchMetricsDays`)

- 網址:`metricsFileUrl(endpoint, symbol, day)` = `<endpoint之路徑(末尾之/可有可無)>/<symbol>/<symbol>-metrics-<day>.zip`,交易對以`encodeURIComponent`編碼,`endpoint`之查詢字串保留、`#`以後不用;帳密依W24送出.每日一個`GET`,不帶查詢參數(`requestRows`之`params`為`{}`,`shape.body`為`'buffer'`).
- 請求之日:`startMs`所在之UTC日至`endMs`所在之UTC日與「現在之前一個UTC日」之較早者(當日之檔日後才發布);逐日依序;各日之列只取`[startMs, endMs]`內者.各日以wsemi`addDay`惰性迭代(起訖同日為一日,起日晚於訖日不請求;W34).
- HTTP 404:該日無檔,列入`missingDays`,不重試、不算失敗.其餘依W13/W17:2xx而`parseMetricsZip`不合格為`invalidResponse`(重試,每次嘗試各印一行`invalid metrics file for symbol[<交易對>] day[<日>] reason[<原因>]`);第一個失敗之日即停止,已取得之各日回傳;`downloadMetrics`回`undefined`並印`can not get metrics-data for symbol[...] kind[...] status[...] code[...] attempts[...] day[...]`.請求之日數大於0而皆無檔時印`no metrics file for symbol[...] days[...] from[...] to[...]`.訊息不帶網址.
- 頻率:`paceRequest`之metrics佇列(`metricsPace`、`'metrics'`;W18),`timeRequestGap`預設100(公開資料檔為CDN之靜態檔,未見官方限額;同K線2xx後之等待);0不排隊.與資金費率互不等待.
- 執行參數:`readRunOpts(fn, rd, METRICS_OPTS)`(W22;無`limit`).
- 回傳之一筆:`{ time, timeMs, sumOpenInterest, sumOpenInterestValue, countToptraderLongShortRatio, sumToptraderLongShortRatio, countLongShortRatio, sumTakerLongShortVolRatio }`(欄名之小駝峰;數值,空值`null`).
- 測試:`unit-metrics` R5、R6;`api-metrics` M1~M5.

### W29 metrics之落檔、續抓與完整性(`saveMetrics`;與W19同形)

- 資料夾`<fdData>/<name>/<type>/metrics/`(不是週期鍵,與K線、資金費率不共用);月檔之檔名、分月、列舉、檢查流程、續抓之掃描、併入、原子寫入與刪除同W19,為`src/monthStore.mjs`之單一實作(W33),`saveMetrics.mjs`只定metrics之格式與識別鍵(`METRICS_STORE`).每列`時間字串, 毫秒, 6欄原字串`(空值為空欄).
- 月檔之檢查(`parseMetricsFile`=`parseMonthFile`配`METRICS_STORE`):檔名、8MiB、至少1列、每列8欄之格式、毫秒嚴格遞增(識別鍵為時刻)且在該月內、首末列之時間字串依`timeZone`相符.
- 續抓:自最新合格月檔之末列時刻(含;其UTC日之檔重新請求)至現在之前一日,無者自`dayStart`之00:00;寫入前重讀併入,只加既有者所無之時刻(既有之列原樣保留);無新列之月不寫.
- 完整性:請求之各日皆為合格之檔或404即`complete: true`;404之日列`missingDays`;某日失敗:其前之各日照存,`failed: [{ ts, te, kind, httpStatus, code, attempts, day }]`;寫檔失敗:該月及其後之月不寫,`kind: 'saveError'`、`day: null`.
- 不合格與讀不到之月檔、刪除之條件、與W15之關係、手動重置:同W19(刪除須本次取完、全部寫成、取得至少1列、整月在請求起點之後、該月無列且刪除前重讀仍不合格).
- 已知:起點越過之404之日(其後之日已取得)不再請求;交易所事後改寫已存之日檔不偵測;已下架或打錯之交易對每次自末列(或`dayStart`)逐日請求至前一日.
- 測試:`unit-metrics` R7;`api-metrics` M6~M10、M10c(未取完時不刪)、M14(讀不到)、M15(建不起資料夾者先於連網失敗);`unit-monthStore` MS1~MS4(W33)、MS14~MS19(W43).

### W30 `readMetrics`、`syncMetrics`與掛出

- `readMetrics(fdData, name, type, opt)`:同W20之`readFunding`(不合格拋`invalid metrics file: <tag>.csv`;讀不到者拋固定訊息,W43;資料夾不存在`[]`).
- `syncMetrics(name, type, endpoint, symbol, opt)`:同W20之`syncFunding`(建立時檢查全部引數與資料口徑、寫入目標之opt;`timeSyncInterval`之判定同W11,預設60000;透傳轉換後之數值;前一輪未結束時略過).
- `WDwdataBinance()`另掛`downloadMetrics`、`saveMetrics`、`syncMetrics`、`readMetrics`、`aggregateMetrics`.
- 測試:`unit-metrics` R12;`unit-intervals` I9;`api-metrics` M11、M12、M14;`api-entrances` N5、N9.

### W31 metrics依週期彙整(`aggregateMetrics`)

- 界線:`readBarGrid`(W21之單一判定;同一組`interval`、`opt`之`saveData`之K線).某根之各欄 = `create_time`落在該根`[開始, 結束)`內、該欄有值之各筆中時刻最晚者之值(某欄皆無值為`null`);`count`為根內筆數,`timeLastMs`為根內最晚一筆之時刻;只列有筆之根.`create_time`等於根之結束者屬下一根,故不含根結束以後之資訊(吃單比之`create_time`為其5分鐘區間之結束).
- `records`逐筆檢測(每欄只讀一次):一般物件(wsemi`isPlainObj`)、`timeMs`整數毫秒時刻(`iseint(timeMs, { use: 'timestamp' })`,範圍同W21;數字字串轉數值)且各筆相異(`must be unique`;重複時結果依順序而定,故拒)、6欄為有限數或`undefined`、`null`(無值).
- 測試:`unit-metrics` R8~R10;`api-metrics` M13(與`saveData`之台北1day逐根對照).

### W32 metrics函數之參數檢測(同W22、W23、W25)

- 一般參數:`endpoint`(`checkEndpoint`)、`symbol`(**組成網址之一段**,`checkPathName(symbol, 'symbol')`,同`name`之規則)、`timeStart`/`timeEnd`(`checkTime`)、`name`/`type`/`fdData`(W23)、`interval`、`records`.`opt`本身與`opt.proxy`(送請求之`downloadMetrics`、`saveMetrics`、`syncMetrics`)依W25;資料口徑與寫入目標之opt依W22;皆先於任何連網、建夾、寫檔、啟動計時器;訊息不帶傳入之值.
- 測試:`unit-metrics` R10、R11;`api-entrances` N1~N3、N7~N9(各入口表含metrics之5個函數).

### W33 月檔存檔之單一實作(`src/monthStore.mjs`;資金費率與metrics共用,主控要求)

- 月檔(每月依`timeZone`之該月1日00:00起一檔`YYYYMM01000000.csv`,每列以`, `分隔且首兩欄為`時間字串, 毫秒`)之下列各項只在`monthStore.mjs`實作一份,`saveFunding.mjs`與`saveMetrics.mjs`不另寫:`reMonthFile`、`monthTagOf`、`monthBounds`(次月以wsemi`addMonth`求,W34;時刻與牆鐘之互轉經`timeZone.mjs`,W41)、`listMonthTags`(直接`readdirSync`:`ENOENT`、`ENOTDIR`為空陣列,其餘拋`failed to read the data folder`,W43)、`parseMonthFile`(檢查流程;`null`只表示不存在或不合格,讀不到者拋,W43)、`scanMonths`(續抓之起點與較新之不合格月檔)、`writeAtomic`(原子寫入:`chkFsResult(fsWriteTextAtomic(fp, text), 'failed to write the month file')`,W37;不再自寫暫存檔與改名)、`mergeMonth`(寫入前重讀併入;建夾經`ensureFolder`,W36)、`saveMonthRows`(依月分組、逐月併入、寫檔失敗即停、不合格月檔之刪除:`chkFsResult(fsDeleteFileSafe(fp), 'failed to remove the month file')`)、`readMonthRows`(讀取與`invalid <label> file: <檔名>`).
- 兩者之差異只以參數`store`傳入:`label`、`cols`、`limitBytes`、`parseRow(cs, timeMs)`(首兩欄以外之欄之檢查與轉換)、`keyOf(row)`與`keyOfNew(v)`(識別鍵:資金費率為`fundingKey`=時刻加費率種類,metrics為時刻)、`msOfNew(v)`、`formatLine(v, timeZone)`、`toRecord(row, timeZone)`.順序規則一律為「毫秒不遞減且同一毫秒之識別鍵相異」(metrics之識別鍵為時刻,故即嚴格遞增).回傳之`failed`項之形狀(`page`或`day`)由各呼叫端組成.
- **資金費率之行為逐位不變**(請求、等待、檔案(含是否重寫)、console、回傳;`saveFunding.mjs`之既有匯出`FUNDING_FOLDER`、`monthTagOf`、`monthBounds`、`formatFundingLine`、`parseFundingFile`、`listMonthTags`、`readFunding`保留):以`test/tools/parityFunding.mjs`對收斂前之`src`對拍(工具先以9項`--mutate`驗過、10個分支記號皆須走到);K線以`test/tools/parity.mjs`對拍.
- 新增以月檔存檔之資料時,一律以`store`接入本模組,不複製上列函數.
- 對拍工具之共用部分(假時鐘、console擷取、輸出樹之列舉、雜湊)只在`test/tools/parityKit.mjs`,`parity.mjs`與`parityFunding.mjs`皆經它.用法:`node test/tools/parityFunding.mjs --base <收斂前之src> [--new ./src] [--quick] [--mutate file|less|number|log|return|query|header|written|sleep]`(離開碼0為無差異,1為有差異,3為分支記號未全走到).
- 盤點:`Grep "reMonthFile =|let writeAtomic|let mergeMonth|let scanMonths|let parseMonthFile|fsWriteTextAtomic|fsDeleteFileSafe" src`:`fsWriteTextAtomic`、`fsDeleteFileSafe`之站點見總表〈寫檔與刪檔之站點〉;`renameSync`、`unlinkSync`於`src`為0(第二輪之前,`gaps.mjs`與`monthStore.mjs`各自寫暫存檔、改名、刪除,BN7、BN9);`Grep "parseMonthFile\(|scanMonths\(|saveMonthRows\(|readMonthRows\(" src`:定義於`monthStore.mjs`,呼叫於`saveFunding.mjs`(`parseFundingFile`、`saveFunding`、`readFunding`)與`saveMetrics.mjs`(`parseMetricsFile`、`saveMetrics`、`readMetrics`).
- 測試:`unit-monthStore` MS1~MS4(兩個實際之`store`各一輪:續抓之起點、刪除之條件與正反對照、**刪除前重讀**(掃描後另一次呼叫已寫成合格者不刪)、寫檔失敗即停與其訊息(W42)、讀取訊息含`label`)、MS5~MS12、MS13(列舉之資料夾種類)、MS14~MS19(讀不到,W43);兩個呼叫端各自之測試即本模組之接線案(`unit-funding` U5、U6,`api-funding` F8~F13c;`unit-metrics` R7,`api-metrics` M6~M11、M10c);變異(共用函數18項、兩個`store`與接線13項)見`sgud/state/state.md`〈最近一次驗證〉.
