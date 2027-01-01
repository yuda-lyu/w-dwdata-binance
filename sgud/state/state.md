# 狀態

本檔為當前已開發功能之最新狀態(現況),接續工作時先讀此檔.只記現況,過程寫入`sgud/exp/experience.md`;規則(藍圖)見`sgud/rule/rulebook.md`.

## 功能與狀態

| 功能 | 狀態 | 規則帳本 | 測試檔 |
|---|---|---|---|
| `downloadData`(下載指定區間之K線,可轉CSV) | 已完成;重試與逾時(回傳值不變);回應之任一列不合格即整個回應無效而重試(晚於1.0.111),重試用盡印彙整行(同`downloadFunding`、`downloadMetrics`;晚於1.0.112) | W13、W14 | `api-requestKlines`(K12)、`api-saveData`、`api-downloadDataRows`(RW1~RW8) |
| 重試與逾時(`requestKlines`) | 已完成;`Retry-After`依標準文法判讀(`src/retryAfter.mjs`),不合文法或日期不存在者依退避,多值只看第一項(晚於1.0.107);退避之倍數先封頂再相乘 | W13 | `api-requestKlines`(K10、K17~K20)、`api-saveDataGaps`、`api-hostTimeZone`(HT13) |
| 嘗試之分類與可達之判定 | 已完成 | W14 | `api-saveDataGaps`、`api-requestKlines` |
| 暫無數據與缺根之標註(每資料夾一個紀錄檔`_gaps.json`、`readGaps`、`useResetGaps`) | 已完成;每次執行讀一次、有變動才原子寫入;讀不到紀錄檔時`saveData`先於連網即失敗、`readGaps`拋錯(晚於1.0.108) | W15、W16、W43 | `unit-gaps`、`api-saveDataGaps`(S20~S26)、`api-saveData`(I8) |
| 新選項之檢測(`noDataTimes`、`timeNoData`無效即拋;其餘無效改用預設;數字字串轉數值;`useResetGaps`只認`true`) | 已完成 | W13、W15 | `unit-gaps`(U6)、`api-requestKlines`(K11、K12)、`api-saveDataGaps`(S14、S23) |
| 與現行版之等價對拍工具(未給新選項、請求皆成功且無缺根時請求、輸出樹、console、回傳逐位相同) | 已完成;`test/tools/parity.mjs` | W12、W13 | 一次性執行(見〈最近一次驗證〉) |
| `aggregate.missing`之成因與基底第一段失敗之修正 | 已完成 | W16 | `unit-gaps`(C1~C3)、`api-saveDataGaps`(S13) |
| `checkDataComplete`(分段檔是否完整) | 已完成;選項經`getOptReader`:`dataNum`、`dataSec`、`timeZone`(含不被辨識之時區名)給了而無效即拋,`mtimeMs`無效為`noMtime`,`timeGrace`無效(含`Infinity`、`'0x10'`)取預設;任一列有空欄或末列不足11欄為`invalidRow`(晚於1.0.111) | W4、W13、W40 | `unit-checkDataComplete`(U11、U11b~U11d)、`unit-optionMatrix`(OM2、OM4~OM6) |
| `saveData` 既有六鍵(`1m`,`5m`,`15m`,`30m`,`1hr`,`4hr`)直接下載 | 已完成;於`Asia/Taipei`與`UTC`下與1.0.59逐位相同 | W4、W9 | `api-saveData`、`api-saveDataIntervals`(T1~T7) |
| `saveData` 新增週期鍵(`3m`,`2hr`,`6hr`,`8hr`,`12hr`,`1day`,`1week`) | 已完成 | W1、W4 | `api-saveDataIntervals`(T1~T6)、`unit-intervals` |
| `opt.aggregateFrom`(`auto`預設、`none`、基底週期鍵)與`getIntervalPlan` | 已完成;預設一律`auto`(不依鍵而異) | W2、W3、W7、W10 | `unit-intervals`、`api-saveDataAggregate` |
| 依時區之界線合併(`aggregateData`) | 已完成;十進位精確加總(`decimal.js`,由wsemi帶入)、基底定稿判定、`aggregate.missing` | W5、W6、W8、W12 | `unit-aggregateData`(A1~A9)、`api-saveDataAggregate`(G1~G17) |
| K線數值之單一判定(`src/klineNum.mjs`之`isKlineNum`:十進位有限數字,收科學記號,不收前後帶空白者;下載之回應列與合併之基底列共用) | 已完成(晚於1.0.112) | W5、W14 | `unit-klineNum`(KN1~KN3)、`api-downloadDataRows`(RW1、RW4、RW8)、`unit-aggregateData`(A7~A9) |
| `syncData`、`syncFunding`、`syncMetrics` | 已完成;建立時檢查週期鍵(`interval`給了而無效即拋)、取得方式、時區,透傳`aggregateFrom`;`run`重複呼叫只建一個計時器,`stop`後可再`run`;`syncData`每輪之時間上限至少1毫秒 | W11、W40 | `api-saveDataAggregate`(G14、G17)、`api-entrances`(N11)、`api-syncDataBudget`(SB1)、`unit-optionMatrix`(OM7、OM10) |
| 請求形狀之一般化(`requestRows`:`isData`、`afterOk`、`send`;`classifyResult`之判定函數) | 已完成;K線經`KLINE_SHAPE`行為逐位不變 | W17 | `unit-funding`(U2)、`api-requestKlines`(K9、K14)、對拍`test/tools/parity.mjs` |
| `downloadFunding`(資金費率歷史之下載、自動分頁、同時刻之一般與特別費率) | 已完成(1.0.82) | W17、W18、W22 | `unit-funding`(U1~U4)、`api-funding`(F1~F7b) |
| 資金費率之頻率節制(行程內排隊,含重試與並行呼叫) | 已完成 | W18 | `api-funding`(F3~F3e) |
| `saveFunding`(月檔落檔、自末筆續抓、寫入前併入、不合格月檔之處置) | 已完成(1.0.82) | W19、W22 | `unit-funding`(U5、U6)、`api-funding`(F8~F13c) |
| `readFunding`、`syncFunding`、`WDwdataBinance()`之掛出 | 已完成(1.0.82) | W20、W22 | `unit-funding`(U7、U7b、U9)、`unit-intervals`(I9)、`api-funding`(F14~F15) |
| `aggregateFunding`(依週期彙整,界線同K線) | 已完成(1.0.82);`records`各筆須為一般物件(wsemi`isPlainObj`,第789項,未發布) | W21、W22 | `unit-funding`(U8、U8b)、`api-funding`(F16) |
| 選項之讀取改用wsemi 1.9.91之共用函數(第789項):各入口一個`rd`(`getReader`/`getNetReader`,依`rd.opt`拒非一般物件之opt)、嚴格鍵`rd.strict`、整數執行參數與同步間隔`rd.int`、路徑參數`chkPath` | 已完成,未發布 | W21、W22、W23、W25 | `unit-funding`(U3、U3b、U3c、U7b、U8b)、`unit-checkPaths`(P1~P6、P5b)、`api-entrances`(N1、N7)、`api-funding`(F7、F13b) |
| 資金費率之連網核對(手動,不在`npm test`) | 已完成:`node test/tools/liveFunding.mjs` | W17、W19 | 手動工具 |
| 溢價指數(`premiumIndexKlines`之`BTCUSDT`、`marketKlines`之`pBTCUSDT`) | 既有函數即可取得(2026-11-30實測兩端點三段90根各欄逐位相同),未改程式,README已載 | — | 無(一次性實測) |
| 組成儲存路徑之參數之單一判定(`name`、`type`、`folder`、`fdData`;K線與資金費率六個公開入口;`opt.fdData`給了而無效即拒) | 已完成(1.0.82);判定與訊息改經wsemi`chkPath`、`opt.fdData`之讀取併為單一`readFdData(rd)`(第789項);路徑之一段拒全形空白等看不見之名稱,根資料夾於Windows拒保留裝置名與以點、空白結尾之段(晚於1.0.111) | W23 | `unit-checkPaths`(P1~P5、P5b、P7)、`api-entrances`(N1~N4、N2b~N2d) |
| `opt.fdData`之相對路徑於呼叫(同步函數為建立)當時定案,其後切換工作目錄者不受影響 | 已完成(晚於1.0.113) | W23 | `api-pathAtCall`、`unit-checkPaths`(P5、P7) |
| 同步間隔之單一判定(`syncData`、`syncFunding`同寫法:十進位整數1~2147483647,其餘改用預設,`opt.debug`警告) | 已完成(1.0.82);改以`rd.int`讀(第789項,未發布) | W11、W20 | `unit-checkPaths`(P6)、`api-entrances`(N5、N6) |
| HTTP以Node內建`fetch`送出(移除`axios`依賴;查詢字串、標頭、帳密、轉址、回應解析、錯誤代碼) | 已完成(1.0.82) | W24 | `api-http`(H1~H8)、`api-requestKlines`;手動對拍`test/tools/parityHttp.mjs`、`parity.mjs --allow-client-headers` |
| `opt`本身非一般物件即拒(K線函數與資金費率函數同一判定);`opt.proxy`給了即拒,代理改由執行環境(`NODE_USE_ENV_PROXY=1`) | 已完成(1.0.82);訊息改`invalid opt: must be a readable object`、判定改依`rd.opt`(第789項,未發布) | W25 | `api-entrances`(N7~N9)、`api-http`(H9)、`unit-funding`(U3c) |
| console之請求網址經遮罩(`maskRequestUrl`:wsemi `maskDiagText`加本套件之查詢樣式,自組參數以外之查詢值與帳密遮為`***`) | 已完成(1.0.82) | W26 | `api-http`(H8、H10~H12) |
| metrics之日檔(zip與CSV)之解析(`readZipSingle`、`parseMetricsZip`、`parseMetricsCsv`) | 已完成(Gitea #270,未發布) | W27 | `unit-metrics`(R1~R4) |
| `downloadMetrics`(公開資料檔之逐日下載、404為無檔、不合格之檔重試、metrics佇列之節制) | 已完成(Gitea #270,未發布) | W28 | `unit-metrics`(R5、R6)、`api-metrics`(M1~M5) |
| `saveMetrics`(月檔落檔、自末列續抓、`missingDays`、不合格月檔之處置) | 已完成(Gitea #270,未發布) | W29、W33 | `unit-metrics`(R7)、`api-metrics`(M6~M10) |
| `readMetrics`、`syncMetrics`、`WDwdataBinance()`之掛出 | 已完成(Gitea #270,未發布);`timeSyncInterval`預設60000(同W11) | W30 | `unit-metrics`(R12)、`unit-intervals`(I9)、`api-metrics`(M11、M12)、`api-entrances`(N5、N9) |
| `aggregateMetrics`(依週期彙整:各欄為根內最晚有值者,界線同K線,與`aggregateFunding`共用`readBarGrid`) | 已完成(Gitea #270,未發布) | W31、W21 | `unit-metrics`(R8~R10)、`api-metrics`(M13) |
| metrics函數之參數檢測(`symbol`為組成網址之一段) | 已完成(Gitea #270,未發布) | W32 | `unit-metrics`(R10、R11)、`api-entrances`(N1~N3、N7~N9) |
| 月檔存檔之單一實作(`src/monthStore.mjs`;資金費率與metrics以`store`參數共用;資金費率之行為逐位不變) | 已完成(Gitea #270,未發布) | W33、W19、W29 | `unit-monthStore`(MS1~MS4)、兩呼叫端之測試(`unit-funding`、`api-funding`、`unit-metrics`、`api-metrics` M10c);對拍`test/tools/parityFunding.mjs`(手動) |
| 日期之曆法運算與存在判定改用wsemi(第846項;`addMonth`、`addDay`、`isday`、`istime`;分段起訖之時、秒加減`addHour`、`addSecond`) | 已完成;依賴wsemi 1.9.121 | W34 | `unit-monthStore`(MS5~MS8)、`api-metrics`(M1b、M1c)、`unit-metrics`(R3)、`unit-checkDataComplete`(U11c) |
| 公開入口之時間下限1970-01-01T00:00:00Z(`dayStart`、`timeStart`、`timeEnd`;文字之年份與依時區換算之毫秒皆須通過;K線之`dayStart`、`timeStart`、`timeEnd`皆拒絕;單一判定在`opts.mjs`、`intervals.mjs`) | 已完成,未發布 | W35、W22 | `api-requestKlines`(K16)、`unit-intervals`(I10)、`api-saveDataAggregate`(G18、G19)、`unit-funding`(U8b)、`api-funding`(F7、F13b)、`unit-metrics`(R10、R11) |
| 資料夾之建立與列舉(`src/folders.mjs`、`listMonthTags`:跟進目錄連結,建不起來以固定訊息拒,先於連網;K線兩種模式、合併資料夾、資金費率與metrics之資料夾;不另判定資料夾是否存在) | 已完成;`saveFunding`、`saveMetrics`改於入口建夾,無資料時留下空資料夾(晚於1.0.111) | W36 | `unit-folders`(FD2、FD3)、`unit-monthStore`(MS9、MS10、MS13)、`api-saveDataWrite`(SW1、SW2)、`api-funding`(F13、F18)、`api-metrics`(M15) |
| 讀不到與不存在分開(`src/fileState.mjs`:分段檔、合併檔、月檔、紀錄檔之狀態、大小、修改時間、內容,與月檔資料夾之列舉;讀不到以固定訊息失敗,既有資料不動,下一次執行自行補做) | 已完成(晚於1.0.108);無重試;依賴wsemi 1.9.127 | W43 | `unit-fileState`(FS1~FS4)、`unit-monthStore`(MS13~MS19)、`unit-gaps`(U14~U18、C7)、`unit-aggregateFolder`(AF6~AF9)、`api-saveDataGaps`(S25~S31、S27b)、`api-funding`(F17)、`api-metrics`(M14) |
| 分段檔、合併檔、月檔、紀錄檔之原子寫入(wsemi `fsWriteTextAtomic`、`fsDeleteFileSafe`)與寫檔失敗之處置:分段與合併檔失敗以固定訊息reject(錯誤碼於`code`,其餘分段照寫,缺根紀錄照更新);月檔失敗為`saveError`;紀錄檔失敗只記錄 | 已完成(晚於1.0.105);占用類錯誤之重試為同步阻塞(排程批次工具可接受);分段檔之修改時間設於暫存檔後才就位,設不了者不就位(晚於1.0.111) | W37、W15、W33 | `api-saveDataWrite`(SW3~SW5、SW9)、`api-saveData`(I13、I14)、`unit-monthStore`(MS11、MS12)、`unit-gaps`(U9) |
| 輸入之時間之寫法、時差與存在(`downloadData`之`timeStart`、`timeEnd`:只收ISO形式,帶`Z`或`±hh:mm`者依其時差,不存在者拒;換算後晚於9999年者帶不帶時差皆拒;`dayStart`:存在之日期) | 已完成(晚於1.0.111;不帶時差者之上限晚於1.0.112) | W38 | `unit-timeText`(TX1~TX5)、`api-downloadDataTime`(DT-A~DT-F)、`api-saveDataWrite`(SW7)、`api-downloadDataOpts`(DD6;年份超出9999者拒)、`unit-intervals`(I10)、`api-saveDataAggregate`(G18) |
| 主入口更名`WDwdataBinance`(舊拼寫`WDwdataBinace`移除,不留別名) | 已完成(晚於1.0.105) | W39 | `api-entrances`(N10)、`api-funding`、`api-http`、`api-metrics` |
| 選項判定表(逐鍵三句判定;K3例外給了而無效即拋:`dayStart`、`timeZone`、`aggregateFrom`、`interval`、`fdData`、`useDryRun`、`noDataTimes`、`timeNoData`、`dataNum`、`dataSec`等;一般鍵無效取預設,`timeGrace`、`timeBudget`不接受`Infinity`與`'0x10'`) | 已完成(晚於1.0.105) | W40、W13 | `unit-optionMatrix`(OM1~OM10) |
| 日光節約主機之分段起訖(`addHour`、`addSecond`線性加減,與主機時區脫鉤) | 已完成(晚於1.0.105) | W34 | `api-dstTimeZone`(DT1~DT3)、`api-hostTimeZone`(HT14;300段之起點與檔名不受主機影響) |
| 時刻與目標時區之牆鐘字串之互轉與執行主機脫鉤(`src/timeZone.mjs`:wsemi `datems2strTZ`、`time2msTZ`;15檔共用) | 已完成(晚於1.0.107);目標時區秋季重複之一小時恆取較早者,不隨執行季節而異;先後一律以毫秒比較;dayjs只剩`opts.mjs`(`isDayStart`,只看正負,無差異) | W41、W34 | `unit-timeZone`(TZ1~TZ6)、`api-downloadDataRows`(RW5~RW7)、`api-hostTimeZone`(HT1~HT15,含HT9b)、`unit-monthStore`(MS5~MS7) |
| 錯誤之印出(固定前綴加`getDiagBriefErr`,不含原始訊息、堆疊、本機路徑;三個同步函數、分段檔與缺根紀錄檔之寫入、月檔之寫入與刪除;檔案以`folders.mjs`之`nameOf`表示) | 已完成(晚於1.0.107) | W42 | `api-syncErrorLog`(SE1、SE2)、`api-saveDataWrite`(SW3、SW4)、`api-saveDataGaps`(S24、S26、S27)、`unit-monthStore`(MS4、MS11、MS12)、`api-funding`(F12)、`api-metrics`(M9) |
| 資金費率與metrics之`endpoint`須為完整之http或https網址(wsemi `isHttpUrl`;K線只檢非空字串,刻意) | 已完成(晚於1.0.107) | W22 | `api-funding`(F7c)、`api-metrics`(M5b) |

## 最近一次驗證

### 相對路徑於呼叫當時定案(dp2096,2027-01-01;晚於1.0.113)

- 範圍:W23.wsemi 1.9.136.新測試檔:`api-pathAtCall`.
- 測試:`npm test`38檔、546案通過,0失敗;掛斷網守門執行,對外連線0次,全程以假`fetch`或本機假交易所,未連真實交易所.
- 修前紅:現行測試對改前`src`有6案紅(`api-pathAtCall` 4案、`unit-checkPaths` 2案);`api-pathAtCall`另2案(`saveFunding`、`saveMetrics`)改前即綠,作回歸案.
- 機械變異(改動行,全部候選):5項全部轉紅.

### 彙整行、時間上限、數值之寫法(dn1981,2026-12-31;晚於1.0.112)

- 範圍:W5、W14、W38;`fdData`(W23)與紀錄檔之時刻(W15)只改註解.wsemi 1.9.132.新測試檔:`unit-klineNum`.
- 測試:`npm test`37檔、540案通過,0失敗.全程以假`fetch`或本機假交易所,未連真實交易所.
- 修前紅:現行測試對改前`src`有11案紅;改回舊寫法與手寫變異共11項全部轉紅.
- 有效輸入之對拍(改前`src`對現行):`test/tools/parity.mjs`全矩陣182案、2,366步、請求11,444次、檔44,237個,差異0.
- 機械變異(改動行,全部候選):`aggregateData`、`klineNum` 61項殺54,補案後再殺1,等價6;`requestKlines`、`downloadData`、`timeZone` 47項殺42,存活5項揭示時間欄仍收前後帶空白者而改碼,`requestKlines`重跑41項殺38,等價3.

### 時間字串、回應列、寫檔與路徑之檢查收嚴(bn1830,2026-12-29;晚於1.0.111)

- 範圍:W4、W5、W11、W13、W14、W15、W17、W19、W22、W23、W34~W38、W40~W42.wsemi 1.9.129.新測試檔:`unit-timeText`、`api-downloadDataTime`、`api-downloadDataRows`、`api-syncDataBudget`;刪除`all`(無鑑別力)與`unit-isExistTime`(所測函數已移除).
- 測試:`npm test`36檔、532案通過,0失敗.全程以假`fetch`或本機假交易所,未連真實交易所.
- 修前紅:現行測試對改前`src`有38案紅.改回即紅(於複本逐項):20項全部轉紅.
- 有效輸入之對拍(改前`src`對現行):`test/tools/parity.mjs`全矩陣與`test/tools/parityFunding.mjs`差異皆0;植入之4種差異皆驗得出.metrics無對拍工具,以既有測試為準.
- 機械變異(改動行,全部候選):共370項,殺死326、存活44;存活者中18項由補案或既有案殺死(已重跑證實),26項等價.

### 配合wsemi 1.9.128(2026-12-26;晚於1.0.109)

- 範圍:W36、W37、W42.只改測試期望與文件,`src`未改:檔案位置被資料夾占用者之代碼`EISDIR`,資料夾位置為一般檔案或懸空連結者`ENOTDIR`,數據資料夾之狀態讀不到者於連網前即拒絕.
- 測試:以wsemi 1.9.128之編譯複本代換後執行全部34檔,共510案:期望改寫前7案紅(即上列之代碼),改寫後重跑該5檔全部通過.未連真實交易所.

### 讀不到與不存在分開(2026-12-25;1.0.109)

- 範圍:W43與連帶之W15、W16、W19、W20、W29、W30、W33、W36、W37、W42.wsemi 1.9.127.新測試檔:`unit-fileState`(FS1~FS4);新測試工具:`test/tools/fsFault.mjs`.
- 測試:逐檔執行匯入所改模組之26檔,442案全部通過;未以`npm test`連跑全套,其餘8檔(`all`、`api-downloadDataOpts`、`api-requestKlines`、`unit-checkDataComplete`、`unit-checkPaths`、`unit-intervalsHost`、`unit-isExistTime`、`unit-timeZone`)未執行.未連真實交易所.
- 修前紅(以修前`src`鏡像對照現行測試):`unit-monthStore` MS14~MS19、`unit-gaps` U14~U18與C7、`unit-aggregateFolder` AF6~AF9、`api-saveDataGaps` S25~S31與S27b、F17、M14;MS13前後皆綠(防回歸).
- 改回即紅(於副本逐項):50項全部轉紅.
- 各站點於狀態、大小、修改時間、內容各步擲`EPERM`、`EBUSY`之前後對照(51種情形×2碼):改前46種有誤(少計之覆寫、刪除、整段重抓,或拋出含路徑之系統錯誤),改後全部以固定訊息失敗或印出且檔案不變;其餘5種前後相同.
- 正常路徑之對拍(改前`src`對現行,本機假交易所):`test/tools/parity.mjs --quick`比對117步(請求998次、檔4052個)、`test/tools/parityFunding.mjs --quick`比對48步(請求196次、檔296個),差異皆0;metrics無對拍工具,以既有測試為準.

### 時間換算與主機脫鉤、`Retry-After`、端點、錯誤之印出(2026-12-24;隨1.0.108)

- 範圍:W13、W22、W34、W38、W41、W42.新測試檔:`unit-timeZone`(TZ1~TZ6)、`api-hostTimeZone`(HT1~HT15,含HT9b)、`api-syncErrorLog`(SE1、SE2).
- 測試:逐檔執行受影響之28檔,441案全部通過;未以`npm test`連跑全套,`unit-checkPaths`、`unit-intervals`、`unit-intervalsHost`、`unit-isExistTime`、`all`共5檔未執行(其直接匯入之`checkPaths.mjs`、`intervals.mjs`、`WDwdataBinance.mjs`未改,`opts.mjs`只改註解).未連真實交易所.
- 改回即紅(於副本逐項):依現在選較早或較晚者(TZ6、HT15)、恆取較晚者(TZ6、HT15)、無效值回`null`(TZ4)、紀錄檔訊息(S24)、分段檔訊息(SW3、SW4)、`nameOf`多帶一段(SW3、SW4、S24、MS4、MS11、MS12)、檔名經dayjs格式化(HT9b等)、年份上限(DD6)、分段起點經dayjs之`add`(HT14等).
- 對拍(與1.0.107之dayjs寫法):見W41;差異只有重複時段內之時刻,與`America/Godthab`、`America/Ojinaga`、`America/Scoresbysund`之切換處附近,後者皆為舊值錯.

### bn1001(2026-12-22;版本仍1.0.105,未發布,`dist/`與`docs/`未重產)

- 範圍:R1主入口更名、P1連結資料夾、P2寫檔失敗拒絕、P3日光節約主機、P4原子寫入、選項判讀(W36~W40;帳本W13、W15、W17、W21、W23、W31、W33~W35同改).wsemi 1.9.121.
- 新測試檔:`unit-folders`(FD1~FD3)、`api-saveDataWrite`(SW1~SW9)、`api-dstTimeZone`(DT1~DT3,子行程`env.TZ`)、`unit-optionMatrix`(OM1~OM10)、`unit-optionNotice`(ON1~ON7)、`api-saveDataGuards`(G1~G6;嚴格鍵訊息逐字、先於連網與建夾)、`api-saveDataHang`(HG1;子行程乾跑,同步懸置之變異以逾時現形)、`unit-intervalsHost`(IH1~IH2;主機預設語系與非整分偏移)、`api-downloadDataOpts`(DD1~DD5;`downloadData`入口之選項與回應列判定)、`unit-isExistTime`(IE1~IE4;`isExistTime`與dayjs解析之對拍)、`unit-aggregateFolder`(AF1~AF5;合併資料夾之建立、占用、連結、內容與`utimesSync`引數)、`api-syncDataOrder`(SO1~SO2;`syncData`建立時之檢測次序與dayStart傳入週期計畫);既有測試補案見規則帳本W36~W40之測試欄.
- 修前紅(以修前`src`鏡像對照現行測試):R1(N10;純修前載入失敗)、P1(SW1、MS9、MS10)、P2(SW3、SW4、SW8、SW9、I13)、P3(DT2)、P4(SW5、MS11、MS12、U9)、K3與BN5(SW7、G18、I10、P5b、U8b、R10)、`[[]]`(SW6)、OM2~OM9共15案;釘住現行行為而前後皆綠者:SW2、OM1、OM3、DT1、DT3及`api-http`、`api-funding`、`api-metrics`等.
- 日光節約對拍(4主機`America/New_York`、`Australia/Lord_Howe`、UTC、`Asia/Taipei`×4目標×切換日,100列):新版輸出與主機時區無關(26組皆同);目標為`Asia/Taipei`或UTC者(預設為前者)輸出於非日光節約主機逐字同修前;有差異者皆為目標有日光節約且分段跨切換日(含台北主機×目標`America/New_York`之`1m`1列).
- 全套437案全綠、eslint(僅`toolg/gDistRollup.mjs`既有之未用匯入)、JSDoc、`readme-lint`、`private-guard`之結果見交付報告(不在此累計).
- mutcheck:agent 八組523項已全數處置(補案轉被殺47、等價17);更名與選項判讀所及之7檔(`monthStore`、`checkPaths`、`aggregateFunding`、`aggregateMetrics`、`downloadFunding`、`syncFunding`、`syncMetrics`)由主控於驗收時補跑,64項全被殺;`WDwdataBinance.mjs`只列出各函數、無邏輯,不跑.
- 主控驗收(2026-12-22):`readFdData`改用wsemi之`rd.strictPath`(行為與訊息不變);全套於台北與`America/New_York`兩種主機時區各跑一次全綠;下游w-trade-strategy以本版源碼跑全套全綠.

- 前輪之驗證紀錄(2026-12-04以前,含各輪之修前紅、變異、對拍)已逐字搬至`sgud/state/state_rounds_20261222.md`.

## 已知缺口與待辦

- K線`saveData`直接下載之分段界線為牆鐘字串之線性加減(wsemi `addHour`),與主機時區無關;各段為本段起點至下一段起點,目標時區有日光節約者於切換日不缺、不重複(W41),惟回撥之一小時內時間標示重複,其第二次出現之根缺漏時不列為缺根而每次重抓(README已載);須合併者須為無日光節約之固定偏移時區.(修正前隨主機時區之日光節約偏移1小時:主機`America/New_York`、目標`America/New_York`等組合之切換日分段終點差1小時,對拍見`api-dstTimeZone`之DT2.)
- metrics(W27~W33;Gitea #270,版本未改(1.0.86)、未發布、`dist/`與`docs/`未重產):起點越過之404之日不再請求(交易所事後補發不補回;回傳之`missingDays`可見);已下架或打錯之交易對每輪自末列逐日請求至前一日;不驗交易所另附之`.CHECKSUM`(以zip之CRC32與長度);不用REST(近30日)補最新一日(最新資料約晚1日);`readMetrics`一次讀入全部月檔(2020-09起約66萬筆,未提供期間篩選);`aggregateMetrics`只提供「根內最晚有值者」一種(平均、首筆、吃單比之量加權等未做;最新之根可能未滿,以`count`、`timeLastMs`判斷);`saveMetrics`首次全期下載時全部日檔之列先留在記憶體至取完才寫(約66萬列,未實測記憶體量);同一資料夾之跨行程同時寫入未上鎖(同資金費率).
- 第789項(改用wsemi 1.9.91之共用函數):版本未改(1.0.82)、未發布、`dist/`與`docs/`未重產.資金費率(W17~W22)、路徑參數與同步間隔(W23、W11)、fetch與opt(W24~W26)已隨1.0.82於2026-11-30發布(以`npm pack`之`src/`核對).
- 資金費率:只往後續抓——只刪中間之月檔不會被補回;交易所事後補登或改寫早於已存末筆之筆不會被偵測;較舊之不合格月檔`saveFunding`不檢查(`readFunding`讀到即拋,處置為刪除該檔及其後之全部月檔).
- 資金費率:頻率節制只限同一行程;同一資料夾之跨行程同時寫入未上鎖(同一行程內以寫入前重讀併入避免遺漏).
- 資金費率:`downloadFunding`任一頁失敗即回`undefined`(要部分結果者用`saveFunding`);`aggregateFunding`只列有結算之根;公開檔案庫之月檔(無標記價格)未納入.
- 資金費率:418、429超限或403用盡重試只停止本次呼叫;同行程之下一次呼叫(含`syncFunding`之下一輪)仍會送出(同K線之作法).
- 資金費率函數之參數檢測依跨套件規格,與K線函數有三項差異(W22末條):K線之`endpoint`、`symbol`等訊息仍為舊格式;K線之`endpoint`只檢非空字串;K線之`timeStart`、`timeEnd`另收日期、時分、毫秒與帶時差之寫法且不檢先後.
- 合併時逐列解析時間字串(每列約15至20微秒);以小週期為基底自很早之`dayStart`回補時,回補未完之每輪會重讀已下載之基底(以`15m`為基底自2020年約24萬列,每輪數秒,且基底各列於該輪內全數留在記憶體,約百餘MB量級,未實測).可改以固定偏移換算、並於處理完之基底分段逐出快取(未做).
- 永久不齊之合併分段(上市日所在之分段、交易所缺棒之分段,含基底已標註缺根者)每輪皆重算並重寫(資料正確;`aggregate.segments`恆非空);回補完成且無此類分段時只重算最新段.
- 偏移之取樣為每7天一次(提案之作法),短於7天之偏移窗不會被偵測(真實時區未知有此情形).
- 有日光節約之時區之直接下載(如`3m`、`1hr`),回撥之一小時內時間標示會重複(既有限制,已寫入README).
- HTTP改用內建`fetch`(W24):未以新用戶端連真實交易所核對(標頭之`User-Agent: node`、`Sec-Fetch-Mode: cors`與舊版不同;`www.binance.com`之`marketKlines`端點與`fapi`端點宜於發布前以`node test/tools/liveFunding.mjs`及`g-*.mjs`手動核對).
- 1.0.81之`dist`(套件進入點)與1.0.81之`src`行為不同:`dist`打包`axios`之瀏覽器版,於Node走其`fetch`轉接器(`url`訊息恆空、取不到回應之`code`多為`ERR_NETWORK`、不自動用環境代理).本版以`src`之行為為準(`url`訊息印經遮罩之網址、`code`為具體代碼),故套件進入點之使用端見到此二項改變(README〈Breaking changes〉).
- `url`訊息之遮罩(W26):路徑內之權杖(非鍵值對形式)不遮;端點自帶之非秘密查詢參數亦顯示為`***`(秘密鍵名無法列舉,未列名者一律遮);主機名稱以`token`、`secret`等結尾且帶埠號者,其後內容一併遮掉.
- 直接匯入`src/`之使用端原靠`HTTP_PROXY`、`HTTPS_PROXY`自動經代理者,須設`NODE_USE_ENV_PROXY=1`或`--use-env-proxy`,否則直接連線且不報錯.
- 內建`fetch`之上限無法由`opt`調整:連線10秒、回應標頭與本體各約300秒(`timeRequest`大於300000時以300秒為準,實測304秒);轉址20次;拒絕連向少數保留埠.
- 上市前之長期間(例:小週期且`dayStart`遠早於上市):紀錄檔為每資料夾一個(`_gaps.json`),每次執行讀一次、有變動才寫;標註前每輪重抓同現行(紀錄每輪更新而重寫整檔),標註後不再請求且紀錄無變動則不寫.`1m`自2017年全為上市前之最壞情形約8萬個分段、檔約27MB(上限64MiB),讀入與逐範圍檢查之成本隨分段數線性增加(每範圍約2個時區字串解析,約數十微秒;實測數字見`sgud/exp/experience_20261201.md`).
- 紀錄檔之`interval`或`timeZone`與本次呼叫不符(直接下載者變更`timeZone`而未換`fdData`)時整檔視為無紀錄並於下次寫入時覆蓋(原有之累計丟失);同分段檔之限制,README已載.
- 有日光節約之時區之直接下載(如`1hr`、`3m`):紀錄檔之範圍須在所屬分段之請求起訖內,分段起訖為線性之牆鐘字串、跨回撥者比名目長1小時,故上界給2小時餘裕(`unit-gaps` U12);回撥重複之一小時內第二次出現之根不記入紀錄檔(W41).
- 行程於寫暫存檔與改名之間被終止時,暫存檔`_gaps.json.<pid>-<時間>-<隨機>.tmp`或`<分段檔名>.<pid>-….tmp`會殘留(檔名含pid,不會被其後之執行清除;不會被當成分段或紀錄,僅為雜檔).
- 紀錄檔有已標註之範圍而其`validCount`、首末相隔不符目前之`noDataTimes`、`timeNoData`時不重新檢查(使用者可事後改選項;重置見W15).
- 錯誤回應(4xx/5xx,400、403、418、429除外)只在同一K線端點於本次對別段回過2xx陣列時算有效觀察;只下載單一分段之執行(即時用途)於該段回錯誤時不計,資料留在暫無數據、下次再抓.
- 主機有日光節約者以1.0.107以前之版本寫出之檔不自動修正:月檔中間各列之`time`有誤而首末兩列相符者仍判為合格並照回;處置(刪除後重跑)見README〈Breaking changes〉之「時間換算與執行主機脫鉤」.
- 讀不到舊分段檔(W43):分段由新到舊邊判定邊下載,故較新之分段已請求並寫成後才失敗(資料正確,該次之缺根紀錄不寫入);同一檔案一直讀不到者每次執行皆失敗,須由使用端排除原因.
- 紀錄檔須清空而一直讀不到其狀態者,該次執行只印出不失敗,留存之紀錄於下次執行再刪(W15).
- 無效回應之訊息每次嘗試各印一行(K線、資金費率、metrics同;W14、W17、W28;刻意).
- `opt.useShowLog`為`true`時之`not complete`訊息含分段檔之完整路徑(刻意,W42).
- 標註之「相隔」依主機之時鐘,主機時鐘向前跳會提早標註(時鐘倒退則不誤標).
- 同一資料夾之兩次`saveData`並行時,紀錄檔為後寫者覆蓋(少計1次,屬保守方向;寫入為原子,不會讀到半檔).
- 必要參數`endpoint`、`symbol`(K線函數與`downloadData`之各引數)之錯誤訊息仍為舊格式`invalid endpoint`等(`name`、`type`、`folder`、`fdData`已依W23改寫).
