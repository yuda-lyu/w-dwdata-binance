# 狀態

本檔為當前已開發功能之最新狀態(現況),接續工作時先讀此檔.只記現況,過程寫入`sgud/exp/experience.md`;規則(藍圖)見`sgud/rule/rulebook.md`.

## 功能與狀態

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| `downloadData`(下載指定區間之K線,可轉CSV) | 已完成;重試與逾時(回傳值不變) | W13 | `api-requestKlines`(K12)、`api-saveData` |
| 重試與逾時(`requestKlines`) | 已完成 | W13 | `api-requestKlines`、`api-saveDataGaps` |
| 嘗試之分類與可達之判定 | 已完成 | W14 | `api-saveDataGaps`、`api-requestKlines` |
| 暫無數據與缺根之標註(每資料夾一個紀錄檔`_gaps.json`、`readGaps`、`useResetGaps`) | 已完成;每次執行讀一次、有變動才原子寫入 | W15、W16 | `unit-gaps`、`api-saveDataGaps`(S20~S24)、`api-saveData`(I8) |
| 新選項之檢測(`noDataTimes`、`timeNoData`無效即拋;其餘無效改用預設;數字字串轉數值;`useResetGaps`只認`true`) | 已完成 | W13、W15 | `unit-gaps`(U6)、`api-requestKlines`(K11、K12)、`api-saveDataGaps`(S14、S23) |
| 與現行版之等價對拍工具(未給新選項、請求皆成功且無缺根時請求、輸出樹、console、回傳逐位相同) | 已完成;`test/tools/parity.mjs` | W12、W13 | 一次性執行(見〈最近一次驗證〉) |
| `aggregate.missing`之成因與基底第一段失敗之修正 | 已完成 | W16 | `unit-gaps`(C1~C3)、`api-saveDataGaps`(S13) |
| `checkDataComplete`(分段檔是否完整) | 已完成,未改動;新增週期鍵之名目收棒案(U9b) | — | `unit-checkDataComplete` |
| `saveData` 既有六鍵(`1m`,`5m`,`15m`,`30m`,`1hr`,`4hr`)直接下載 | 已完成;於`Asia/Taipei`與`UTC`下與1.0.59逐位相同 | W4、W9 | `api-saveData`、`api-saveDataIntervals`(T1~T7) |
| `saveData` 新增週期鍵(`3m`,`2hr`,`6hr`,`8hr`,`12hr`,`1day`,`1week`) | 已完成 | W1、W4 | `api-saveDataIntervals`(T1~T6)、`unit-intervals` |
| `opt.aggregateFrom`(`auto`預設、`none`、基底週期鍵)與`getIntervalPlan` | 已完成;預設一律`auto`(不依鍵而異) | W2、W3、W7、W10 | `unit-intervals`、`api-saveDataAggregate` |
| 依時區之界線合併(`aggregateData`) | 已完成;十進位精確加總、基底定稿判定、`aggregate.missing` | W5、W6、W8、W12 | `unit-aggregateData`、`api-saveDataAggregate`(G1~G17) |
| `syncData` | 已完成;建立時檢查週期鍵、取得方式、時區,透傳`aggregateFrom` | W11 | `api-saveDataAggregate`(G14、G17) |
| 請求形狀之一般化(`requestRows`:`isData`、`afterOk`、`send`;`classifyResult`之判定函數) | 已完成;K線經`KLINE_SHAPE`行為逐位不變 | W17 | `unit-funding`(U2)、`api-requestKlines`(K9、K14)、對拍`test/tools/parity.mjs` |
| `downloadFunding`(資金費率歷史之下載、自動分頁、同時刻之一般與特別費率) | 已完成(1.0.82) | W17、W18、W22 | `unit-funding`(U1~U4)、`api-funding`(F1~F7b) |
| 資金費率之頻率節制(行程內排隊,含重試與並行呼叫) | 已完成 | W18 | `api-funding`(F3~F3e) |
| `saveFunding`(月檔落檔、自末筆續抓、寫入前併入、不合格月檔之處置) | 已完成(1.0.82) | W19、W22 | `unit-funding`(U5、U6)、`api-funding`(F8~F13c) |
| `readFunding`、`syncFunding`、`WDwdataBinace()`之掛出 | 已完成(1.0.82) | W20、W22 | `unit-funding`(U7、U7b、U9)、`unit-intervals`(I9)、`api-funding`(F14~F15) |
| `aggregateFunding`(依週期彙整,界線同K線) | 已完成(1.0.82);`records`各筆須為一般物件(wsemi`isPlainObj`,第789項,未發布) | W21、W22 | `unit-funding`(U8、U8b)、`api-funding`(F16) |
| 選項之讀取改用wsemi 1.9.91之共用函數(第789項):各入口一個`rd`(`getReader`/`getNetReader`,依`rd.opt`拒非一般物件之opt)、嚴格鍵`rd.strict`、整數執行參數與同步間隔`rd.int`、路徑參數`chkPath` | 已完成,未發布 | W21、W22、W23、W25 | `unit-funding`(U3、U3b、U3c、U7b、U8b)、`unit-checkPaths`(P1~P6、P5b)、`api-entrances`(N1、N7)、`api-funding`(F7、F13b) |
| 資金費率之連網核對(手動,不在`npm test`) | 已完成:`node test/tools/liveFunding.mjs` | W17、W19 | 手動工具 |
| 溢價指數(`premiumIndexKlines`之`BTCUSDT`、`marketKlines`之`pBTCUSDT`) | 既有函數即可取得(2026-11-30實測兩端點三段90根各欄逐位相同),未改程式,README已載 | — | 無(一次性實測) |
| 組成儲存路徑之參數之單一判定(`name`、`type`、`folder`、`fdData`;K線與資金費率六個公開入口;`opt.fdData`給了而無效即拒) | 已完成(1.0.82);判定與訊息改經wsemi`chkPath`、`opt.fdData`之讀取併為單一`readFdData(rd)`(第789項,未發布) | W23 | `unit-checkPaths`(P1~P5、P5b)、`api-entrances`(N1~N4、N2b) |
| 同步間隔之單一判定(`syncData`、`syncFunding`同寫法:十進位整數1~2147483647,其餘改用預設,`opt.debug`警告) | 已完成(1.0.82);改以`rd.int`讀(第789項,未發布) | W11、W20 | `unit-checkPaths`(P6)、`api-entrances`(N5、N6) |
| HTTP以Node內建`fetch`送出(移除`axios`依賴;查詢字串、標頭、帳密、轉址、回應解析、錯誤代碼) | 已完成(1.0.82) | W24 | `api-http`(H1~H8)、`api-requestKlines`;手動對拍`test/tools/parityHttp.mjs`、`parity.mjs --allow-client-headers` |
| `opt`本身非一般物件即拒(K線函數與資金費率函數同一判定);`opt.proxy`給了即拒,代理改由執行環境(`NODE_USE_ENV_PROXY=1`) | 已完成(1.0.82);訊息改`invalid opt: must be a readable object`、判定改依`rd.opt`(第789項,未發布) | W25 | `api-entrances`(N7~N9)、`api-http`(H9)、`unit-funding`(U3c) |
| console之請求網址經遮罩(`maskRequestUrl`:wsemi `maskDiagText`加本套件之查詢樣式,自組參數以外之查詢值與帳密遮為`***`) | 已完成(1.0.82) | W26 | `api-http`(H8、H10~H12) |
| metrics之日檔(zip與CSV)之解析(`readZipSingle`、`parseMetricsZip`、`parseMetricsCsv`) | 已完成(Gitea #270,未發布) | W27 | `unit-metrics`(R1~R4) |
| `downloadMetrics`(公開資料檔之逐日下載、404為無檔、不合格之檔重試、metrics佇列之節制) | 已完成(Gitea #270,未發布) | W28 | `unit-metrics`(R5、R6)、`api-metrics`(M1~M5) |
| `saveMetrics`(月檔落檔、自末列續抓、`missingDays`、不合格月檔之處置) | 已完成(Gitea #270,未發布) | W29、W33 | `unit-metrics`(R7)、`api-metrics`(M6~M10) |
| `readMetrics`、`syncMetrics`、`WDwdataBinace()`之掛出 | 已完成(Gitea #270,未發布);`timeSyncInterval`預設60000(同W11) | W30 | `unit-metrics`(R12)、`unit-intervals`(I9)、`api-metrics`(M11、M12)、`api-entrances`(N5、N9) |
| `aggregateMetrics`(依週期彙整:各欄為根內最晚有值者,界線同K線,與`aggregateFunding`共用`readBarGrid`) | 已完成(Gitea #270,未發布) | W31、W21 | `unit-metrics`(R8~R10)、`api-metrics`(M13) |
| metrics函數之參數檢測(`symbol`為組成網址之一段) | 已完成(Gitea #270,未發布) | W32 | `unit-metrics`(R10、R11)、`api-entrances`(N1~N3、N7~N9) |
| 月檔存檔之單一實作(`src/monthStore.mjs`;資金費率與metrics以`store`參數共用;資金費率之行為逐位不變) | 已完成(Gitea #270,未發布) | W33、W19、W29 | `unit-monthStore`(MS1~MS4)、兩呼叫端之測試(`unit-funding`、`api-funding`、`unit-metrics`、`api-metrics` M10c);對拍`test/tools/parityFunding.mjs`(手動) |
| 日期之曆法運算與存在判定改用wsemi(第846項;`addMonth`、`addDay`、`isday`、`istime`;時區轉換續用dayjs,`package.json`不宣告) | 已完成,未發布;依賴wsemi 1.9.97 | W34 | `unit-monthStore`(MS5~MS8)、`api-metrics`(M1b、M1c)、`unit-metrics`(R3)、`unit-checkDataComplete`(U11c) |
| 公開入口之時間下限1970-01-01T00:00:00Z(`dayStart`、`timeStart`、`timeEnd`;文字之年份與依時區換算之毫秒皆須通過;K線之`dayStart`改用預設、其餘拒絕;單一判定在`opts.mjs`) | 已完成,未發布 | W35、W22 | `api-requestKlines`(K16)、`unit-intervals`(I10)、`api-saveDataAggregate`(G18、G19)、`unit-funding`(U8b)、`api-funding`(F7、F13b)、`unit-metrics`(R10、R11) |

## 最近一次驗證

- 2026-12-04(第846項補輪,公開入口之時間下限統一為1970-01-01T00:00:00Z,W35;版本仍為1.0.88,未發布;`dist/`重建、`docs/`未重產):全套`npm test`301案綠連跑3次、`npm pack`解開之目錄(依鎖檔`npm ci`)1次綠;eslint(`--ext .mjs src test g-*.mjs`)0錯;解析守門下`dist`與`src`一致.修前紅:K16、F7、F13b、U8b、R10、R11、I10、G18(G19之段距斷言另紅,為既有之主機日光節約偏移,斷言已改);變異26項25項被殺(其中`getOffsets`之判定經補`unit-intervals` I10一案後被殺),`syncData`之判定1項為等價(6,864組下游採用值0差異);分段起訖實測87,920筆與真`saveData` 25組0違反;`parity.mjs --quick`(117步)、`parityFunding.mjs`(96步)、一次性metrics對拍(720步)0差異.
- 2026-12-03(第846項補輪,公開`downloadData`之`timeStart`、`timeEnd`以`00`起首拒收;版本仍為1.0.88,未發布;`dist/`重建、`docs/`未重產):全套`npm test`300案綠連跑3次、`npm pack`解開之目錄1次綠;eslint(`--ext .mjs src test g-*.mjs`)0錯;解析守門下`dist`與`src`一致;修前紅K16(`0099-12-31T23:59:59`送出1999-12-31之請求);變異8項全殺;`parity.mjs --quick`(117步)0差異.
- 2026-12-03(第846項補輪,`opt.dayStart`年份0000~0099視為無效;版本仍為1.0.88,未發布;`dist/`重建、`docs/`未重產):全套`npm test`299案綠連跑3次、`npm pack`解開之目錄1次綠;eslint(`--ext .mjs src test g-*.mjs`)0錯;解析守門下`dist`與`src`一致.修前紅:I10、G18與以舊訊息之鏡像之U8b、R10、R11、F13b;變異9項8項被殺,`syncData`之判定1項為等價(其後之`getIntervalPlan`與`saveData`再判定一次;G18比對輸出樹逐檔相同).判定窮舉372萬案0差異(只年份0000~0099之日由收改拒);`parity.mjs --quick`(117步)、`parityFunding.mjs`(96步)、一次性metrics對拍(720步)0差異.
- 2026-12-03(第846項,日期處理改用wsemi,W34;wsemi升為1.9.97,版本仍為1.0.88,未發布;`dist/`以`toolg/gDistRollup.mjs`重建、`docs/`未重產):改前全套290案綠;改後全套`npm test`297案綠,最終程式4次與`npm pack`解開之目錄(依鎖檔`npm ci`)1次皆綠,改動之4檔(`unit-monthStore`、`unit-metrics`、`api-metrics`、`unit-checkDataComplete`)連跑20次各61案綠;eslint(`--ext .mjs src test g-*.mjs`)0錯;解開目錄之`dist`與`src`匯出同15個函數、行為一致(解析守門下).
- 同輪修前紅:對改前`src`,`unit-monthStore` MS6、`api-metrics` M1c紅(其後依複審補之MS8、M1c非有限起訖、`unit-checkDataComplete` U11c對補修前之`src`紅);變異21項(含外審所列之錯誤實作5項)全數被殺.對拍(基準為改前`src`):`test/tools/parity.mjs`全矩陣182案、2,366步、請求11,444次、檔44,237個、console 6,602列,0差異;`test/tools/parityFunding.mjs`96步0差異(分支記號10/10);一次性metrics對拍720步、請求5,020次、檔2,180個、console 2,450列,0差異(工具各先以變異驗過).
- 2026-12-02(Gitea #270修正輪:metrics五函數與月檔存檔之收斂W27~W33;版本仍為1.0.86,未發布、`dist/`與`docs/`未重產):全套`npm test` 290案綠(1.0.86之256案加`unit-metrics` 12、`api-metrics` 14、`unit-monthStore` 8),同一指令共5次皆綠;改動與新增之7檔(`unit-monthStore`、`unit-metrics`、`api-metrics`、`unit-funding`、`api-funding`、`api-entrances`、`unit-intervals`)連跑20次各100案綠;另一工作目錄之複本(src與test)再跑全套290案綠;eslint(`--ext .mjs src test g-*.mjs`)0錯,`jsdoc -c .jsdoc`(輸出至`./tmp`)無error;以`gDistRollup`同一設定(含`zlib`)建置至`./tmp`之UMD(147,531位元組)於Node載入,掛出15個函數,metrics之讀取與彙整可用.
- 同輪對拍(基準為收斂前、metrics前之1.0.86之`src`):`test/tools/parityFunding.mjs`全矩陣(4時區×2種時鐘)96步、請求392次、等待359次、檔592個、console 156列,0處差異,分支記號10/10(工具先以9項`--mutate`驗過皆判有差異);`test/tools/parity.mjs`(K線)全矩陣182案、2,366步、請求11,444次、檔44,237個、console 6,602列,0處差異(`--quick --mutate query`判99處差異).
- 同輪修前紅(改動後之`test/`置於1.0.86之`src`):248案綠、9紅(`api-entrances` N1、N2、N3、N5、N7、N8、N9與`unit-intervals` I9為`saveMetrics is not a function`等;`unit-metrics`、`api-metrics`、`unit-monthStore`為新模組不存在而載入失敗).變異41項(`monthStore.mjs`之共用函數18、兩個`store`與兩呼叫端之接線13、草案之zip/CSV/逐日下載/空參數之網址/彙整/界線10)全數被殺;首輪存活2項(刪除前重讀之防護、metrics於未取完時傳入完成)經補`unit-monthStore` MS3與`api-metrics` M10c後被殺.
- 同輪連網抽驗(公開資料檔,共11個請求):BTCUSDT 2020-09-01(576列、相異288)、2021-05-22(`0E-8` 20處、空欄10列)、2022-11-08(`""` 576處)、2025-06-01(未排序)、2024-01-01(首筆同README)皆合格且列數同獨立計數;`.CHECKSUM`與zip之sha256相同;上市前之日與月檔回404;`saveMetrics`自2日前起取2日576列、再跑只請求1日且不寫.

- 2026-12-01(第789項,改用wsemi 1.9.91之共用函數;wsemi升為1.9.91,版本仍為1.0.82,未發布、`dist/`與`docs/`未重產):全套`npm test`同一指令256案綠連跑5次(各約1分);改動之4檔(`unit-checkPaths`、`unit-funding`、`api-entrances`、`api-funding`)連跑20次各61案綠;`npm pack`解開之目錄為工作目錄再跑全套256案綠;eslint(`--ext .mjs src test g-*.mjs`)0錯,`jsdoc -c .jsdoc`(輸出至`./tmp`)無error;以`gDistRollup`同一設定建置至`./tmp`之UMD(137,514位元組)可載入且新訊息與`src`相同.
- 同輪修前紅(改動之4檔對HEAD之`src`):13案紅(行為紅9:路徑一段之訊息P1、P3、P5b、N1,opt之訊息U7b、F7、F13b、N7,`records`之類別實例U8b;介面紅4:新匯出`getReader`、`readFdData`不存在之P5、U3、U3b、U3c),48案綠;繼承之`fdData`、`timeZone`與`records`之類別實例另以探測對照(修前讀到繼承值、收類別實例).變異16項15項被殺,1項存活為等價(`readFunding`不經`getReader`仍由`rd.strict`拒,訊息逐字相同);`rd.int`與自寫之整數讀取以16萬案對拍0差異.
- 2026-11-30(console之請求網址遮罩,W26;版本仍為1.0.81,未發布、`dist/`與`docs/`未重產):全套`npm test`255案綠(下一項之252案加`api-http` H10~H12;H8之轉址網址期望改為遮罩);`api-http`連跑20次、全套再跑4次、`npm pack`解開之目錄再跑一次皆綠;eslint(`--ext .mjs src test g-*.mjs`)0錯,`jsdoc -c .jsdoc`(輸出至`./tmp`)無error;以`gDistRollup`同一設定建置至`./tmp`之UMD(136,027位元組,gzip 47,389)與`src`對同8組端點之`downloadData`、`saveData`之console逐列相同、不含秘密值.
- 同輪對拍:`parity.mjs`全矩陣182案、2,366步、請求11,444次、檔44,237個、console 6,602列,對1.0.81之`src`(`--allow-client-headers`)與對本項前之`src`皆0處差異(工具另以`log`、`file`、`query`三種`--mutate`驗過皆判有差異);`parityHttp.mjs`83案對本項前之`src`只`endpoint-with-query`、`endpoint-query-and-hash`2案(端點查詢值改顯示`***`),對1.0.81之`src`7案(下一項之5案加此2案).
- 同輪修前紅(新案對本項前之`src`):`api-http` H8、H10~H12紅,其餘綠;變異27項全數被殺.
- 2026-11-30(HTTP改用內建`fetch`、移除`axios`、`opt`收嚴;版本仍為1.0.81,未發布、`dist/`與`docs/`未重產):全套`npm test`252案綠(1.0.81之240案——下一項所記239案以`--dry-run`逐檔實數為240——加`api-http` 9、`api-entrances` N7~N9 3;`api-requestKlines`K9與`unit-funding`U2之回應物件改用`Headers`),全套連跑5輪、`api-http`+`api-entrances`+`api-requestKlines`連跑20輪、於`npm pack`解開之目錄再跑一輪皆綠;eslint(`--ext .mjs src test g-*.mjs`)0錯,`jsdoc -c .jsdoc`(輸出至`./tmp`)無error;以`gDistRollup`同一設定建置至`./tmp`之UMD可載入執行,不含`axios`(193,783位元組→135,737,gzip 67,470→47,108).
- 同輪對拍(基準1.0.81):`parity.mjs --allow-client-headers`全矩陣182案、2,366步、請求11,444次、檔44,237個、console 6,602列,0處差異(對1.0.81之`src`與對版控中`dist`之墊片各一次);標頭差異只有HTTP用戶端預設值(`src`:`accept`、`accept-encoding`、`accept-language`、`sec-fetch-mode`、`user-agent`;`dist`:`accept`、`user-agent`);工具先以7項`--mutate`驗過皆判有差異.`parityHttp.mjs`異常案83案(含連線逾時、自簽憑證)對`src`只5案有差異(轉址上限20對21、無法解析之回應與保留埠之`code`、帶帳密之`url`訊息、`symbol`特殊字元之編碼).
- 同輪修前紅(新案對1.0.81之`src`):`api-http` H1、H6~H9,`api-entrances` N7、N8,`api-requestKlines` K9紅,其餘(行為保持)綠;變異35項全數被殺.
- 2026-11-30(Gitea #252,路徑參數收嚴、同步間隔、README中文化;版本仍為1.0.80,未發布、`dist/`與`docs/`未重產):全套`npm test`239案綠(前一項之227案加`unit-checkPaths` 6、`api-entrances` 6);兩新檔與`unit-gaps`、`unit-funding`於另一工作目錄之複本以`--parallel`連跑20次皆綠;eslint(`--ext .mjs src test g-fundingBTCUSDT.mjs`)0錯,`jsdoc -c .jsdoc`(輸出至`./tmp`)無error;以`gDistRollup`同一設定建置至`./tmp`之UMD可載入並拒收不合格路徑參數.
- 同輪K線行為對拍(基準為1.0.80之src,`test/tools/parity.mjs`全矩陣):182案、2,366步、請求11,444次、檔44,237個、console 6,602列,0處差異;工具先以7項`--mutate`驗過皆判有差異.另以一次性腳本比對:合格之`name`、`type`26值×2參數之請求、輸出樹、回傳0差異(植入差異52案皆判有差異);`syncData`之`timeSyncInterval` 47值只有1.0.80間隔超過2147483647之10值不同(改為60000).
- 同輪變異34項(路徑判定、保留名、平台固定、各入口不走共用判定、只讀一次、同步間隔之上下限與接線)全數被殺.
- 2026-11-30(Gitea #252,資金費率;版本仍為1.0.80,未發布、`dist/`與`docs/`未重產):全套`npm test`227案綠(原181案加新增46案:`unit-funding` 13、`api-funding` 31、`api-requestKlines` K14與K15);資金費率兩檔於另一工作目錄之複本連跑20次皆綠;eslint(`--ext .mjs src test`)0錯,`jsdoc -c .jsdoc`(輸出至`./tmp`)無error;以`gDistRollup`同一設定建置至`./tmp`之UMD可載入執行.
- K線行為對拍(同日,基準為一般化前之1.0.80 src,`test/tools/parity.mjs`):182案、2,366步、請求11,444次、檔44,237個、console 6,602列,0處差異;工具先以7項`--mutate`(file、header、query、log、mtime、clock、return)驗過皆判有差異.K14、K15於1.0.80 src亦通過.
- 變異(同日):資金費率與請求形狀之變異72項全數被殺(含拿掉分頁、續抓不接、彙整界線含右端、間隔不等待、K線形狀判斷錯置).
- 連網核對(同日,`node test/tools/liveFunding.mjs`)L1~L5通過.

- 日期:2026-11-19(Gitea #183 修正輪);全套`npm test`綠(見回報);版本仍為1.0.59(未改`version`、未發布、`dist/`與`docs/`未重產).
- 與1.0.59之等價對拍(一次性,不在本庫):既有六鍵×`Asia/Taipei`與`UTC`×(預設、明給`none`)× 8個步驟,請求、檔案、回傳值、console輸出逐位相同.
- 2026-11-19(Gitea #192 修正輪,提案附件套於1.0.62後依裁定調整:紀錄檔改每資料夾一個、選項檢測改依輸入檢測規格):全套181案綠(`npm test`);與1.0.62之等價對拍以本庫`test/tools/parity.mjs`執行(假交易所、假時鐘,含固定與前進式兩種時鐘):182案(13週期鍵×7時區×2種取得方式)× 2種時鐘 × 6步 + `downloadData`,共2,366步、請求11,444次、檔44,237個、console 6,602列,0處差異;方法與工具自身之變異驗證(7項變異皆判為有差異)見`sgud/exp/experience.md`.變異測試55項(重試、停止、分類、標註、清零、紀錄檔之格式與逐項檢查、原子寫入與有變動才寫、重置、選項檢測),54項被殺、1項存活為等價變異(`saveData`入口重複之`getGapOpts`,`saveNative`內同一檢查仍先於連網與建夾).版本仍為1.0.62(未改`version`、未發布、`dist/`與`docs/`未重產).
- 2026-11-19(重試與缺根,附件原樣):全套171案綠;與1.0.61之等價對拍(一次性,不在本庫,假時鐘與假交易所):全部週期鍵×多時區×取得方式×多步驟(含竄改、乾跑、前進式時鐘加`timeBudget`、跨月與跨年),未給新選項、請求皆成功且交易所無缺根時請求(含標頭)、輸出樹(檔名、內容、修改時間)、console輸出、回傳逐位相同,方法見`sgud/exp/experience.md`.

## 已知缺口與待辦

- K線`saveData`之分段起點隨**主機**時區之日光節約偏移1小時(既有,第846項發現,未改):目標時區之偏移非0(含預設之`Asia/Taipei`、`Etc/GMT-8`;`UTC`不受影響)且主機時區有日光節約(例:`America/New_York`、`Europe/London`;台北機僅1974、1975、1979年)時,`vt.add(n, 'hour').format(...)`(dayjs固定偏移實例之加法經主機本地時間)算出之起點於夏令期間偏移,分段檔名隨之改變,跨切換之段長多或少1小時(小週期之該段筆數不符而每次重抓,未實測).探測:主機`America/New_York`、目標`Etc/GMT-8`、2024-03-01起每24小時300段中238段起點偏移.
- 第846項:`saveData`分段之時、秒加減續用dayjs(wsemi無對應);`intervals.mjs`之偏移取得以`Intl`.
- metrics(W27~W33;Gitea #270,版本未改(1.0.86)、未發布、`dist/`與`docs/`未重產):起點越過之404之日不再請求(交易所事後補發不補回;回傳之`missingDays`可見);已下架或打錯之交易對每輪自末列逐日請求至前一日;不驗交易所另附之`.CHECKSUM`(以zip之CRC32與長度);不用REST(近30日)補最新一日(最新資料約晚1日);`readMetrics`一次讀入全部月檔(2020-09起約66萬筆,未提供期間篩選);`aggregateMetrics`只提供「根內最晚有值者」一種(平均、首筆、吃單比之量加權等未做;最新之根可能未滿,以`count`、`timeLastMs`判斷);`saveMetrics`首次全期下載時全部日檔之列先留在記憶體至取完才寫(約66萬列,未實測記憶體量);同一資料夾之跨行程同時寫入未上鎖(同資金費率).
- 第789項(改用wsemi 1.9.91之共用函數):版本未改(1.0.82)、未發布、`dist/`與`docs/`未重產.資金費率(W17~W22)、路徑參數與同步間隔(W23、W11)、fetch與opt(W24~W26)已隨1.0.82於2026-11-30發布(以`npm pack`之`src/`核對).
- K線函數(`downloadData`、`saveData`、`syncData`、`getIntervalPlan`)除`opt.proxy`、`opt.fdData`、`opt.timeSyncInterval`外之鍵仍以lodash`get`讀:繼承之鍵亦讀、同一鍵於各層可讀多次、存取器拋錯時原錯誤外拋(`getIntervalPlan`之`aggregateFrom`等);`timeZone`非字串、`dayStart`無效靜默改用預設(既有,W22末條).全面改經`rd`屬另案(未做).
- `gaps.mjs`之紀錄檔與`monthStore.mjs`之月檔(資金費率與metrics)以自寫之「寫暫存檔再改名」寫入;wsemi 1.9.91之`fsWriteTextAtomic`(獨佔建立暫存檔、改名前核對身分、忙碌碼重試)是否可替換未評估(第789項範圍外).
- 資金費率:只往後續抓——只刪中間之月檔不會被補回;交易所事後補登或改寫早於已存末筆之筆不會被偵測;較舊之不合格月檔`saveFunding`不檢查(`readFunding`讀到即拋,處置為刪除該檔及其後之全部月檔).
- 資金費率:頻率節制只限同一行程;同一資料夾之跨行程同時寫入未上鎖(同一行程內以寫入前重讀併入避免遺漏).
- 資金費率:`downloadFunding`任一頁失敗即回`undefined`(要部分結果者用`saveFunding`);`aggregateFunding`只列有結算之根;公開檔案庫之月檔(無標記價格)未納入.
- 資金費率:418、429超限或403用盡重試只停止本次呼叫;同行程之下一次呼叫(含`syncFunding`之下一輪)仍會送出(同K線之作法).
- `fdData`之各段不檢查Windows保留裝置名(它是使用端指定之整條路徑,主控裁定維持).
- 資金費率函數之參數檢測依跨套件規格(W22),與K線函數之處置有別(W22末條);K線之`endpoint`、`symbol`等訊息仍為舊格式.
- 合併時逐列以dayjs解析時間字串;以小週期為基底自很早之`dayStart`回補時,回補未完之每輪會重讀已下載之基底(以`15m`為基底自2020年約24萬列,每輪數秒,且基底各列於該輪內全數留在記憶體,約百餘MB量級,未實測).可改以固定偏移換算、並於處理完之基底分段逐出快取(未做).
- 永久不齊之合併分段(上市日所在之分段、交易所缺棒之分段,含基底已標註缺根者)每輪皆重算並重寫(資料正確;`aggregate.segments`恆非空);回補完成且無此類分段時只重算最新段.
- 偏移之取樣為每7天一次(提案之作法),短於7天之偏移窗不會被偵測(真實時區未知有此情形).
- `syncData`之`opt.interval`給了非字串時仍靜默改用`'1m'`(既有行為,依規格K3;`saveData`則視為無效而拋錯).
- 有日光節約之時區之直接下載(如`3m`、`1hr`),回撥之一小時內時間標示會重複(既有限制,已寫入README).
- HTTP改用內建`fetch`(W24):未以新用戶端連真實交易所核對(標頭之`User-Agent: node`、`Sec-Fetch-Mode: cors`與舊版不同;`www.binance.com`之`marketKlines`端點與`fapi`端點宜於發布前以`node test/tools/liveFunding.mjs`及`g-*.mjs`手動核對).
- 1.0.81之`dist`(套件進入點)與1.0.81之`src`行為不同:`dist`打包`axios`之瀏覽器版,於Node走其`fetch`轉接器(`url`訊息恆空、取不到回應之`code`多為`ERR_NETWORK`、不自動用環境代理).本版以`src`之行為為準(`url`訊息印經遮罩之網址、`code`為具體代碼),故套件進入點之使用端見到此二項改變(README〈Breaking changes〉).
- `url`訊息之遮罩(W26):路徑內之權杖(非鍵值對形式)不遮;端點自帶之非秘密查詢參數亦顯示為`***`(秘密鍵名無法列舉,未列名者一律遮);主機名稱以`token`、`secret`等結尾且帶埠號者,其後內容一併遮掉.
- 直接匯入`src/`之使用端原靠`HTTP_PROXY`、`HTTPS_PROXY`自動經代理者,須設`NODE_USE_ENV_PROXY=1`或`--use-env-proxy`,否則直接連線且不報錯.
- 內建`fetch`之上限無法由`opt`調整:連線10秒、回應標頭與本體各約300秒(`timeRequest`大於300000時以300秒為準,實測304秒);轉址20次;拒絕連向少數保留埠.
- 上市前之長期間(例:小週期且`dayStart`遠早於上市):紀錄檔為每資料夾一個(`_gaps.json`),每次執行讀一次、有變動才寫;標註前每輪重抓同現行(紀錄每輪更新而重寫整檔),標註後不再請求且紀錄無變動則不寫.`1m`自2017年全為上市前之最壞情形約8萬個分段、檔約27MB(上限64MiB),讀入與逐範圍檢查之成本隨分段數線性增加(每範圍約2個時區字串解析,約數十微秒;實測數字見`sgud/exp/experience.md`).
- 紀錄檔之`interval`或`timeZone`與本次呼叫不符(直接下載者變更`timeZone`而未換`fdData`)時整檔視為無紀錄並於下次寫入時覆蓋(原有之累計丟失);同分段檔之限制,README已載.
- 有日光節約之時區之直接下載(如`1hr`、`3m`):紀錄檔之範圍須在所屬分段之請求起訖內,分段起訖為線性之牆鐘字串、跨回撥者比名目長1小時,故上界給2小時餘裕(`unit-gaps` U12);回撥重複之一小時內之根,`from`之牆鐘字串往返解析可能錯置一小時,該範圍不合格時整檔視為無紀錄而重新累計(既有之時間標示限制).
- 行程於寫暫存檔與改名之間被終止時,暫存檔`_gaps.json.<pid>.tmp`會殘留(檔名含pid,不會被其後之執行清除;不會被當成分段或紀錄,僅為雜檔).
- 紀錄檔有已標註之範圍而其`validCount`、首末相隔不符目前之`noDataTimes`、`timeNoData`時不重新檢查(使用者可事後改選項;重置見W15).
- 錯誤回應(4xx/5xx,400、403、418、429除外)只在同一K線端點於本次對別段回過2xx陣列時算有效觀察;只下載單一分段之執行(即時用途)於該段回錯誤時不計,資料留在暫無數據、下次再抓.
- 紀錄檔之`from`以分段檔之時區字串存放,有日光節約之時區之直接下載於回撥之一小時內解析可能錯置一小時或被視為不合格而重新累計(同既有之時間標示限制).
- 標註之「相隔」依主機之時鐘,主機時鐘向前跳會提早標註(時鐘倒退則不誤標).
- 同一資料夾之兩次`saveData`並行時,紀錄檔為後寫者覆蓋(少計1次,屬保守方向;寫入為原子,不會讀到半檔).
- 必要參數`endpoint`、`symbol`(K線函數與`downloadData`之各引數)之錯誤訊息仍為舊格式`invalid endpoint`等(`name`、`type`、`folder`、`fdData`已依W23改寫).
