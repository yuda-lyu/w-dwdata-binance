# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

本檔之規則源自使用端之需求(Gitea #183:新增週期鍵與依指定時區之界線合併),規格見`README.md`〈Intervals and day boundary〉與`src/intervals.mjs`、`src/saveData.mjs`之JSDoc;W17~W22源自使用端之需求(Gitea #252:資金費率歷史之下載、落檔與續抓、依週期彙整),規格見`README.md`〈Funding rate history〉與`src/downloadFunding.mjs`、`src/saveFunding.mjs`、`src/syncFunding.mjs`、`src/aggregateFunding.mjs`、`src/fundingCommon.mjs`之JSDoc;參數檢測與診斷輸出依跨套件規格〈輸入參數之檢測機制〉〈診斷輸出與遮罩〉(W22、W26).測試之執行:`npm test`;單檔:`npx mocha --no-parallel test/<檔> --timeout 180000`.

## 軸

- **週期鍵**(13):`1m`,`3m`,`5m`,`15m`,`30m`,`1hr`,`2hr`,`4hr`,`6hr`,`8hr`,`12hr`,`1day`,`1week`.既有六鍵=`1m`,`5m`,`15m`,`30m`,`1hr`,`4hr`.
- **取得方式**(`opt.aggregateFrom`):`'auto'`(預設,`undefined`與`null`視為未給)、`'none'`、基底週期鍵.
- **時區偏移**:期間(`dayStart`前1天至現在後366天)內之偏移集合:單一偏移(整點、半點、45分)、多偏移(日光節約或歷史改偏移)、無效(非IANA名、小於30分、非整分鐘).
- **輸出**:直接下載(資料夾`<週期鍵>`)、合併(資料夾`<週期鍵>_tz<±HHMM>_d<dayStart>_from<基底>`,基底`<基底>_tz<±HHMM>_d<dayStart>`).
- **下游可見之差異**:請求(送交易所之週期與區間)、資料夾與檔名、檔案內容與修改時間、回傳值、拋錯訊息與時機.
- **資金費率**(W17~W22):每頁之回應(合格、空頁、恰為`limit`之滿頁、同一時刻之兩種費率種類、不合格之形狀、各HTTP類別與停止)×失敗之頁(首頁、中間之頁)×呼叫之並行(單一、同行程同時多個)×已存之狀態(無、合格、最新月檔不合格、較新之不合格月檔、寫檔失敗、刪除失敗、變更時區、同時進行之另一次呼叫)×時區(台北、UTC、固定偏移字串、半點偏移、日光節約)×結算之間隔(8、4、3、1小時,晚數毫秒;特別資金費率晚3毫秒、晚1秒、同一毫秒)×參數(一般參數、opt本身、資料口徑與寫入目標之opt、執行參數)×無效形態(未給、型別錯、空、NUL、讀取即拋錯).

## 規則

### W1 週期表與不變式

- 週期表唯一來源為`getIntervals()`(`src/intervals.mjs`),每次回傳新物件;每鍵`hourInterval*3600 === dataNum*dataSec`;`dataInterval`為送交易所之週期(`1hr`→`1h`).不納入`1s`(合約端不支援)、`3d`(現貨與合約溢價指數之開盤對齊不同)、`1M`(長度不固定).
- 週期鍵之判定只認週期表自有之鍵(不經原型鏈:`'constructor'`、`'toString'`、`'__proto__'`皆不支援;wsemi之`haskey`以`in`判定,不可用於此).
- 盤點:`Grep "haskey\(" src`(應無對週期表之使用);`Grep "hasOwn\(" src/intervals.mjs`.
- 測試:`unit-intervals` I1、I5;`api-saveDataIntervals` T1(13鍵×2時區)、T2.

### W2 `aggregateFrom` 之預設與有效值(主控裁定 1、4)

- 未給(`undefined`、`null`)一律為`'auto'`,**不依週期鍵而異**(不留雙重語意).`'none'`=原生格線;基底週期鍵=以之為基底合併.
- 給了而無效(非字串、不是`auto`/`none`/週期鍵含原型鏈名、不整除目標或格線與時區之界線不對齊)即拋,**不改用預設**(改用預設會使輸出之界線靜默錯置),先於任何連網、建夾、寫檔.
- 盤點:`Grep "aggregateFrom" src`:僅`intervals.mjs`(判定)、`saveData.mjs`(傳給`getIntervalPlan`)、`syncData.mjs`(傳給`getIntervalPlan`與`saveData`).
- 測試:`unit-intervals` I2、I2b、I4、I4b;`api-saveDataAggregate` G7、G17;`api-saveDataIntervals` T7.

### W3 取得方式之決定(`getIntervalPlan`)

- 目標之原生格線於期間內各偏移下皆與時區之界線對齊者→直接下載(有日光節約之時區亦可,如`3m`、`1hr`);否則取「能整除目標且格線對齊」之最大原生週期為基底合併;`'none'`一律直接下載.
- 對齊判準:基底每根`b`秒、錨點`a`(`1week`為4天,其餘0),須整除目標秒數(故不長於目標)、且`(目標錨點-偏移秒-a) mod b === 0`.偏移為整分鐘,故`1m`恆為候選,auto一定有基底(`unit-intervals` I3b以多時區多週期鍵驗證不拋找不到基底).
- 回傳`{ interval, mode, key, base, baseKey, count, dataSec, utcOffset }`;`mode`為`'native'`或`'aggregate'`;`'none'`或多偏移時`utcOffset`為`null`.
- 測試:`unit-intervals` I2b、I3、I3b、I4;`api-saveDataAggregate` G1~G5.

### W4 直接下載之日界與分段

- 直接下載時各根以交易所之UTC格線起訖,`opt.timeZone`只決定時間字串之標示與分段起點;分段起點不在格點上者每段仍為應有筆數,末根之收棒晚於段終點,完整與否以末根之名目收棒判定(`checkDataComplete`);最新分段於首根開盤前回應為空時不寫檔、`timeLast`與`timeKeep`為`undefined`.
- 不送交易所之`timeZone`參數(合約之klines與溢價指數klines不解析).
- 測試:`api-saveDataIntervals` T1、T3~T6.

### W5 合併之規則

- 各根以時區之界線起訖(每根等長);開=首根之開、高=最高、低=最低、收=末根之收;量、成交額、筆數、主動買入量與額=十進位精確加總(字串→BigInt,不經浮點,小數位數取各根最大者),高低輸出原字串;開始時間=首根、結束時間=末根.
- 測試:`unit-aggregateData` A1、A2;`api-saveDataAggregate` G1~G4(與逐分鐘聚合之對照解逐位相同).

### W6 不齊之處置

- 目標根之基底各根須齊全且已定稿(基底所在分段檔之修改時間不早於該基底根之名目收棒加`opt.timeGrace`),否則不輸出並列入回傳之`aggregate.missing = [{ time, have, need, reason }]`(`open`/`gap`/`notFinal`/`invalidBase`;早於最早一根基底資料者不列).合併分段檔以修改時間判定是否重算,刪除即強制重算.
- 測試:`api-saveDataAggregate` G9、G10、G15.

### W7 固定偏移與時區檢測

- 須合併者,時區須於期間內為固定偏移,否則拋`invalid opt.timeZone: must be a fixed-offset time zone without daylight saving time, e.g. 'Etc/GMT+5' or '-05:00'`;直接下載者不要求(日光節約回撥之一小時內時間標示會重複,屬既有限制).
- 時區於所有取得方式(含`'none'`)皆先檢測:非執行環境可辨識之IANA名(含不支援偏移字串之執行環境)、偏移非整分鐘、絕對值小於30分之非零偏移皆拋(dayjs會把絕對值16以內之偏移值當成小時);偏移以Intl之`longOffset`取得,不經dayjs.
- 盤點:`Grep "timeZone" src/intervals.mjs`.
- 測試:`unit-intervals` I6、I7、I8;`api-saveDataAggregate` G3、G3b、G7、G8.

### W8 資料夾互不共用

- 合併之基底與合併之輸出皆不與直接下載之`<週期鍵>`資料夾共用,資料夾名含偏移與`dayStart`;不同時區或不同`dayStart`之呼叫各用各的資料夾.直接下載之資料夾與行為不變.
- 測試:`api-saveDataAggregate` G1、G6、G16.

### W9 既有六鍵於台北與UTC逐位不變(主控裁定 1)

- 既有六鍵未給`aggregateFrom`時,於`Asia/Taipei`與`UTC`下為直接下載:請求、資料夾、檔名、檔案內容與修改時間、回傳值、console輸出與舊版逐位相同.
- 於目標之原生格線與時區之界線不對齊之時區(UTC+5:30之`1hr`、UTC+9之`4hr`等)改為合併;有日光節約之時區而須合併者(如`America/New_York`之`4hr`)拋錯;明給`'none'`者為原生格線.以上為破壞性變更,寫於README〈Breaking changes〉.
- 測試:`api-saveDataIntervals` T7(以`'none'`之既有路徑對拍,12組);`api-saveDataAggregate` G4、G5、G8;與舊版之逐位對拍為一次性之核實(舊版不在本庫),方法見`sgud/exp/experience.md`.

### W10 訊息格式與拋錯時機(輸入參數檢測規格V17、V19、V20)

- 週期鍵無效:`invalid interval: must be one of <各週期鍵,以逗號加空白分隔>`(含非字串),不回顯輸入值,拋錯前不印週期表.
- `aggregateFrom`無效:`invalid opt.aggregateFrom: must be one of auto, none, <各週期鍵>`;不整除或不對齊:`invalid opt.aggregateFrom: must be an interval that divides interval and aligns with the boundaries of timeZone`.
- 時區:`invalid opt.timeZone: must be an IANA time zone name on this runtime, e.g. 'Etc/GMT-8'`、`must be zero or a UTC offset of at least 30 minutes`、`must be a time zone whose UTC offset is in whole minutes`、`must be a non-empty string`(僅直接呼叫`getOffsets`)、固定偏移之訊息見W7.
- 全部檢測先於任何副作用(連網、建夾、寫檔、啟動計時器).
- 測試:`unit-intervals` I4b、I5、I6;`api-saveDataIntervals` T2;`api-saveDataAggregate` G7、G8、G17.

### W11 `syncData`

- 建立時即以`getIntervalPlan`檢查週期鍵、`aggregateFrom`、`timeZone`,無效即拋(未啟動計時器、不建夾),並把`aggregateFrom`透傳給`saveData`;`name`、`type`、`opt.fdData`依W23於建立時檢查.
- 同步間隔`opt.timeSyncInterval`:`syncData`與`syncFunding`同一判定(`readTimeSyncInterval`,`src/opts.mjs`)——須為1~2147483647之整數(數字,或wsemi`iseint`認可之十進位數字字串;十六、二、八進位字串與轉換後遺失精度之字串如`'1000.0000000000000001'`無效),否則改用60000(超過者`setInterval`會改以1毫秒觸發,形同不節制請求),`opt.debug`恰為`true`時警告(`opt.funLog`或`console.warn`,不含傳入之值).各入口不另做寬鬆轉換.
- 盤點:`Grep "setInterval\(" src`(只在`syncData.mjs`、`syncFunding.mjs`),其間隔皆來自`Grep "readTimeSyncInterval\(" src`之回傳.
- 測試:`api-saveDataAggregate` G14、G17;`unit-checkPaths` P6;`api-entrances` N5、N6.

### W12 回傳

- 直接下載:`{ timeKeep, timeLast, items }`,同舊版.合併:`items`為基底之下載分段,`timeLast`、`timeKeep`為最新兩根已輸出之目標根之開始時間,另含`aggregate: { key, base, baseKey, count, utcOffset, fd, segments, missing }`;乾跑不合併(`segments`、`missing`為空).
- 測試:`api-saveDataAggregate` G1、G5、G11.
- 請求失敗或有缺根時之新欄位見W16;請求皆成功且無缺根時回傳與上列相同(不含新欄位).

### W13 重試與逾時

- 原則:抓與用分開;每次抓取重試,取不到先視為暫無數據(W15).
- 每段一次嘗試 = 最多 1 + `retryTimes`(預設3)次請求;第i次重試前等`timeRetry × 3^(i−1)`毫秒(預設1、3、9秒),每次不超過`timeRetryMax`(預設60000);429附`Retry-After`(秒數或HTTP日期)且不超過上限時依之.
- 重試之情形:連線錯誤、逾時、HTTP 5xx、429、403、HTTP 2xx而回應非陣列;不重試:400、其餘4xx、418.
- 停止本次執行之後續請求(未處理之段列入`failed`,`attempts: 0`,不算觀察):418;429之`Retry-After`超過上限或用盡重試;403用盡重試;連續`netFailTimes`(預設3,0為不停止)段皆為連線層失敗(連線錯誤、逾時),其間有其他結果之段則重新計數.
- 單一請求自送出至收完回應超過`timeRequest`(預設30000)即中止(原無逾時、可永久卡住).
- 請求成功時不多送請求、不多等待、不多印;等待一律經`src/timers.mjs`之`sleep`(測試注入以記錄而不真的等).
- 新選項之檢測(`src/opts.mjs`之`readIntOpt`,以wsemi`iseint`判定):`undefined`與`null`視為未給(用預設);整數類接受數字字串並轉為數值後使用(K7、K4:`'3'`即3),非整數、`Infinity`、`NaN`、`'0x10'`、布林、物件、超出安全整數或範圍者無效.範圍:次數(`retryTimes`、`netFailTimes`)為`use: 'count'`(0~4294967295),計時毫秒(`timeRetry`、`timeRetryMax`、`timeRequest`)為`use: 'timer'`(0~2147483647,`timeRequest`須≥1;超過者`setTimeout`會改以1毫秒觸發),`noDataTimes`須≥1(安全整數,以極大之次數表示「不標註」為合法用法),`timeNoData`須≥0(安全整數).
  - **給了而無效即拋**`invalid opt.<名稱>: must be <種類>`(不帶輸入值;V17先於任何連網、建夾、寫檔;`saveData`為reject、`syncData`於建立時同步拋、未啟動計時器):`noDataTimes`、`timeNoData`——決定何時永久標註為缺根、之後不再抓,改用預設會使資料靜默缺漏(決定資料口徑之opt,規格§11).
  - **給了而無效改用預設(不拋)**(K3):`retryTimes`、`timeRetry`、`timeRetryMax`、`timeRequest`、`netFailTimes`(執行參數,含公開之`downloadData`).
  - `useResetGaps`:只有`true`為啟用,其餘值視為未給(不拋).
- 測試:`api-requestKlines` K1~K13;`api-saveDataGaps` S4、S11、S12、S14、S17、S18、S23;`api-saveData` I7、I7b、I10;`unit-gaps` U6.

### W14 每次嘗試之分類

- 應有之根 = 分段請求起訖(同`downloadData`之`startTime`、`endTime`)內之UTC原生格點(`1week`加4天錨點),且名目收棒加`timeGrace`不晚於該次請求前之時刻(恰等於者計入);不以`dataNum`判定.
- 已取得之根 = 該次回應之各根 ∪ 嘗試後分段檔之各根;應有而未取得者依該次嘗試分類:2xx陣列(含空陣列) ⇒ 有效觀察(`missing`);4xx/5xx(400、403、418、429除外)且同一K線端點於本次執行對別的分段回過2xx陣列 ⇒ 有效觀察(`httpError`);其餘(連線錯誤、逾時、400、403、418、429、2xx而非陣列、3xx等其餘非2xx、本次無任何2xx陣列回應之4xx/5xx) ⇒ 不算觀察.不以其他端點(如時間端點)補認可達:只下載單一分段而該段回錯誤、或端點路徑有誤而一律404,皆不計.
- 每次執行每根至多1次有效觀察(每段每次執行只嘗試一次).
- 測試:`api-saveDataGaps` S8、S8x、S9、S10、S19;`unit-gaps` U1;`api-requestKlines` K9.

### W15 標註、紀錄檔、完整性、手動重置

- 標註(於有效觀察之當下判定):有效觀察 ≥ `noDataTimes`(預設3),且首次與最近一次有效觀察相隔 ≥ `timeNoData`(預設604800000;依主機時鐘,向前跳會提早標註).不算觀察只累計`uncounted`,不改次數與時刻;已標註者不再累計;任何一次取得該根即刪除其紀錄.
- 紀錄檔**每資料夾一個**`_gaps.json`(與分段CSV同夾;分段只讀`.csv`,故紀錄檔與暫存檔`_gaps.json.<pid>.tmp`不會被當成分段;合併時只在基底資料夾):`{ v: 1, interval, timeZone, ranges: [{ tag, from, to, n, state, validCount, firstValid, lastValid, lastKind, lastHttpStatus, lastCode, uncounted, lastUncountedKind, markedAt }] }`;各範圍帶所屬分段`tag`,同一分段內連續且紀錄相同之根合併為一個範圍(跨分段不合併),檔內每範圍一列;依`tag`與起點排序;無任何`pending`與`nodata`時不存在(清空即刪檔).
- 讀寫(`src/gaps.mjs`之`openGapStore`):**每次執行讀一次**(檔不存在時不讀;`saveData`讀入後交給`aggregateData`共用,不重讀)、**有變動才寫**(未更動不寫、不改修改時間),寫入為先寫暫存檔再改名(原子);只在需要逐根更新之分段才展開範圍,其餘分段之範圍(含時間字串)原樣保留;寫入失敗印`can not save file`而不中斷(回傳之`gaps`為記憶體中之本次紀錄).
- 讀取時逐範圍檢查:檔頭`v`為1、`interval`為週期表之鍵、`timeZone`非空字串、`ranges`為非空陣列(給了呼叫端之週期鍵與時區者,檔頭須相符,不符即整檔視為無紀錄);`tag`為14位數字;`state`、`validCount`(1以上)與`uncounted`(0以上)為整數且不超過上限(10^9)、`firstValid`與`lastValid`可解析、`markedAt`於`nodata`時可解析而於`pending`時為`null`、`lastKind`、`lastHttpStatus`、`lastCode`、`lastUncountedKind`之型別;自`from`起之`n`根皆於原生格線上且於該`tag`分段之請求起訖內(以算術判定,`n`過大即不合格,不逐根展開;有日光節約之時區之直接下載,分段起訖為線性之牆鐘字串,跨回撥之分段實際比名目長1小時,故上界容許2小時餘裕)、`to`與`from`、`n`一致(`n`為1而`to`與`from`為同一字串者免再解析,`n`大於1而`to`與`from`同字串者不合格)、全檔各範圍之根不重疊(含不同`tag`解析為同一時刻者)、檔案不超過64MiB、大括號之數量不遠多於合法範圍之可能數量(`JSON.parse`前先擋下以空物件灌滿之巨檔,免得建出數千萬個物件);不合格者整檔視為無紀錄(不拋錯、不提早標註),下次更新時以正確內容覆蓋(無紀錄則刪除);`readGaps`於不合格時回空陣列.
  - **檔案上限64MiB之理由**:粒度由每段一檔改為每資料夾一檔後,大小隨有缺根之分段數增加;每範圍約300~350位元組,每個有缺根之分段至少一個範圍.最壞情形為最小週期`1m`(每段1小時)自2017年至今約8萬個分段全為上市前,每段一個範圍約27MB;取其2倍餘,使合法之檔不致被拒而丟失累計(丟失即須重新觀察至少7天),同時令損毀之巨檔不被讀入.
- 完整性(只在紀錄中有該分段時生效):有`pending` ⇒ `'pending'`(每次執行重抓);只有`nodata` ⇒ 分段檔之筆數 = 應有之根 − 已標註之根且末根已定稿即完整;整段皆已標註者無分段檔亦完整.
- 手動重置:刪除紀錄檔,或`useResetGaps: true`(本次先刪**期間內各分段之範圍**並寫入,期間外之分段之範圍不動;乾跑不刪;`syncData`不透傳).`useResetGaps`只有`true`為啟用.標註後不定期重新確認.
- 測試:`api-saveDataGaps` S1~S7、S10、S14、S16、S20、S22、S24;`unit-gaps` U2~U11、C5、C6;`api-saveData` I8.

### W16 回傳與合併之成因

- `saveData`另於非空時含`failed: [{ tag, ts, te, kind, httpStatus, code, attempts, counted }]`與`gaps: [{ tag, from, to, n, state, ... }]`(期間內各段之紀錄,不只本次;期間外之分段之範圍不列);`items[].reason`另有`'pending'`;合併時兩者為基底之值.
- `readGaps(fdData, name, type, folder)`(亦掛於`WDwdataBinace()`):讀該資料夾之`_gaps.json`;不連網、不寫檔、不限期間.
- `aggregate.missing`之`'gap'`元素,於缺之基底根有紀錄或其分段本次請求失敗時另含`cause`(最嚴者:`unobserved` > `unknown` > `pending` > `nodata`)、`causes`(各成因之根數),含`pending`者另含`validCount`(最少)、`firstValid`(最早);缺之基底根全為`unknown`時不附(同1.0.61).成因:有紀錄者依其狀態,否則基底分段本次請求失敗者為`unobserved`,其餘為`unknown`.其餘`reason`之元素不變.
- 修正:基底第一段請求失敗時其目標根原被當成上市前而不列;現缺之基底根所在之分段於本次`failed`者即列入(不論該失敗是否為有效觀察,故5xx而已有`pending`紀錄者亦列入),真正上市前(未失敗)之`pending`、`nodata`照舊不列.
- 測試:`api-saveDataGaps` S1、S2、S8、S11、S13、S15、S19;`unit-gaps` C1~C4、U7;`unit-aggregateData` A1;`api-saveDataAggregate` G9、G10.

### W17 資金費率之下載(`downloadFunding`;回應之形狀與K線之分類不變)

- 資金費率端點(幣安`GET /fapi/v1/fundingRate`)之回應為物件之陣列,不是K線:結算之間隔不固定(8、4、1小時,切換時另有3小時等)、結算時刻常晚於整點數毫秒,股票類永續另有特別資金費率(`rateType: 'Special'`,股利調整),晚於一般者數毫秒至約1秒——故不以筆數或W14/W15之缺根判定完整.
- 請求之形狀(`src/requestKlines.mjs`):`requestRows(endpoint, params, fo, ctx, hooks, shape)`為共用之重試迴圈,`shape = { isData(data, params), afterOk(), send(request) }`;`send`選填,給了則**每次請求(含重試)**經它送出(供節制頻率),未給直接送出;`requestKlines`=`requestRows`配`KLINE_SHAPE`(`isKlineData`:陣列且各列皆為陣列;`afterOk`:`delay(100)`;無`send`),非`async`、回傳同一個Promise;`classifyResult(rr, isData = isKlineData)`.**K線之行為逐位不變**(請求、檔案、console、回傳;以`test/tools/parity.mjs`對一般化前之版本對拍,工具先以`--mutate`驗過).
- 資金費率之形狀(`isFundingData`):陣列(含空)、筆數不超過`limit`、各筆合格(`isFundingRow`:物件;`fundingTime`非負安全整數;`fundingRate`十進位數字字串(不收指數寫法);`markPrice`未給、`null`、空字串或十進位數字字串;`rateType`未給、`null`或英文字母)、`fundingTime`**不遞減且皆在`[startTime, endTime]`內,同一時刻之各筆`rateType`相異**(未給、`null`、空字串視為同一種).不合格者`invalidResponse`而重試,每次各印一行`invalid funding response for symbol[<交易對>]`.
- 分頁(`fetchFundingRows`):每頁送`{ symbol, startTime, endTime, limit }`;`startTime`至少1(交易所把0當成未給而回最近之筆);下一頁之`startTime`=前一頁末筆之`fundingTime`(含,同一時刻之另一費率種類不遺漏),已取得之筆(時刻+費率種類)略過;整頁皆已取得時改自末筆+1(免無窮迴圈);某頁不足`limit`即取完.各頁沿用W13之重試、逾時、分類與停止;任一頁失敗即停止,已取得之各頁回傳於`rows`.
- `downloadFunding`:`timeStart`、`timeEnd`依`opt.timeZone`,`timeEnd`含該秒(+999毫秒),不得早於`timeStart`.回傳`{ time, timeMs, rate, rateText, markPrice, rateType }`之陣列(無資料`[]`;任一頁失敗`undefined`,並印`can not get funding-data for symbol[...] kind[...] status[...] code[...] attempts[...] page[...]`).
- 測試:`unit-funding` U1、U2、U4;`api-funding` F1、F2、F2b、F4~F7;`api-requestKlines` K9、K14;連網之核對`test/tools/liveFunding.mjs`(手動).

### W18 資金費率之頻率與每頁筆數

- 官方限額(2026-11-30讀官方文件Get-Funding-Rate-History):`limit` ≤ 200 為每IP每5分鐘500次(與`GET /fapi/v1/fundingInfo`共用),`limit` > 200 為每IP每5分鐘100次;`limit`預設100、上限1000.
- `paceRequest`(`src/downloadFunding.mjs`):`timeRequestGap`大於0時,行程內全部資金費率請求(含重試、含同時進行之各次呼叫)**排隊逐一送出**,每次送出與前一次請求結束至少相隔`timeRequestGap`(預設3500;每5分鐘至多約86次);等待經`timers.sleep`;時鐘倒退至多等`gap`;0不排隊不等待.K線之`delay(100)`不套用.
- `limit`:預設1000,**下限2**(同一時刻可有一般與特別各一筆,下限2使其可於同一頁取得、換頁不遺漏),上限1000.
- 同一IP之多個行程須自行錯開(未做跨行程節制).
- 測試:`unit-funding` U3;`api-funding` F1、F3、F3b~F3e.

### W19 資金費率之落檔、續抓與完整性(`saveFunding`;與W15之關係)

- 資料夾`<fdData>/<name>/<type>/fundingRate/`:不是週期鍵、亦非合併之資料夾名,故與K線各資料夾不共用(W8).每月(依`opt.timeZone`)一檔`YYYYMM01000000.csv`,每列`時間字串, 毫秒, 費率, 標記價格, 費率種類`(費率與標記價格為交易所之原字串);原子寫入(`<檔>.<pid>.tmp`再改名);無新筆之月不寫;無任何筆不建夾.
- 月檔之檢查(`parseFundingFile`):檔名為月首tag(月01~12)、不超過8MiB、至少1列;每列5欄之格式;毫秒不遞減(同一毫秒之費率種類相異)且皆在該月內;首末列之時間字串與毫秒依`timeZone`相符.
- 續抓:由新到舊找第一個合格之月檔,自其末筆之時刻(含)請求至現在(無者自`dayStart`之00:00起);各筆依月分組,由舊到新逐月併入:**寫入前重讀該月檔**,只加既有者所無之筆(時刻+費率種類),依時刻排序(同時刻既有在前)——同時進行之另一次呼叫已寫入之筆不被刪去.
- 完整性(取代W14/W15):各頁不遞減且在起訖內、首頁自已存之末筆時刻起、下一頁自前頁末筆時刻起、某頁不足`limit`即取完(`complete: true`).任一頁失敗:已取得之頁照存、`complete: false`、`failed: [{ ts, te, kind, httpStatus, code, attempts, page }]`;寫檔失敗:該月及其後之月不寫、`kind: 'saveError'`.
- 不合格之月檔:比合格之最新月檔新者視為不存在(重抓覆寫).刪除只在**本次取完、全部寫成、取得至少1筆(交易所確有回答此交易對)、該月整月在請求起點之後、該月無任何筆、且刪除前重讀仍不合格**時;較舊者不檢查(`readFunding`讀到即拋).變更`timeZone`者既有月檔皆不合格,自`dayStart`重抓覆寫,早於起點之月檔不動.
- **與W15之關係**:不使用`_gaps.json`、無`noDataTimes`/`timeNoData`/`useResetGaps`(資金費率之「沒有」無法與「尚未結算」「間隔改變」區分).手動重置:刪除資料夾,或刪除自某月起之全部月檔.
- 回傳`{ fd, timeFrom, timeLast, added, segments: [{ tag, n, added }], complete }`,未取完時另含`failed`;`timeFrom`為本次請求之起點(含).
- 測試:`unit-funding` U4~U6;`api-funding` F8~F13、F9b、F9c、F10b、F11b、F11c.

### W20 `readFunding`、`syncFunding`與掛出

- `readFunding(fdData, name, type, opt)`:只讀月檔之檔名,逐檔`parseFundingFile`,不合格拋`invalid funding file: <tag>.csv`;資料夾不存在`[]`;不連網、不寫檔.
- `syncFunding(name, type, endpoint, symbol, opt)`:建立時檢查全部引數與決定資料口徑、寫入目標之opt(無效即拋,未啟動計時器);`timeSyncInterval`之判定同`syncData`(W11);透傳轉換後之數值;前一輪未結束時略過.
- `WDwdataBinace()`另掛`downloadFunding`、`saveFunding`、`syncFunding`、`readFunding`、`aggregateFunding`.
- 測試:`unit-funding` U7、U9;`unit-intervals` I9;`api-funding` F8、F14、F14b、F15.

### W21 依週期彙整(`aggregateFunding`)

- 某根之資金費率 = 結算時刻落在該根`[開始, 結束)`內之各筆(含特別資金費率)之和與筆數;界線同一組`interval`、`opt`之`saveData`之K線(`getIntervalPlan`;直接下載者UTC格線,`1week`加4天錨點;合併者`timeZone`固定偏移之界線,相位同`aggregateData`);`time`同K線分段檔第一欄.和以`rateText`十進位精確加總(`aggregateData`之`decSum`);只列有結算之根.
- `records`逐筆檢測並取出轉換後之值(每欄只讀一次):各筆須為一般物件(wsemi`isPlainObj`;陣列、類別實例、`Map`、`Date`、已撤銷之Proxy拒`invalid records[i]: must be an object`,讀欄拋錯拒`must be a readable object`)、`timeMs`安全整數(數字字串轉數值)、`rateText`十進位數字字串.
- 測試:`unit-funding` U8、U8b;`api-funding` F16(與`saveData`合併之日線逐根對照).

### W22 資金費率函數之參數檢測(依跨套件規格;`src/fundingCommon.mjs`)

- 一般參數無效即拒(async者reject、sync者throw),先於任何連網、建夾、寫檔、啟動計時器:`endpoint`(http或https網址)、`symbol`(非空字串)、`timeStart`/`timeEnd`(`istime`且年份0100以後——dayjs把0000~0099年解為1900~1999)、`name`/`type`/`readFunding`之`fdData`(組成路徑之參數,依W23)、`interval`、`records`.
- `opt`本身:見W25(`getReader`;拒`invalid opt: must be a readable object`).各函數於入口取一個讀取函數`rd`(wsemi`getOptReader`:只讀一般物件之自有屬性,每鍵只取一次並快取),其後之選項皆經`rd`讀,不另以`opt[key]`或`get`讀.
- 決定資料口徑或寫入目標之opt(`timeZone`、`dayStart`、`aggregateFrom`、`fdData`):`rd.strict`讀取,`undefined`與`null`用預設,給了而無效(含讀取拋錯)拒絕——改用預設會使資料靜默錯置、缺漏或寫到他處.`timeZone`之check為`isestr`(其餘由`getOffsets`)、`dayStart`為`isday`;`aggregateFrom`之值由`getIntervalPlan`判定(訊息列出全部週期鍵),`rd.strict`只取值並把讀取拋錯轉為`must be one of auto, none or an interval key`;`fdData`見W23.
- 執行參數(`limit`、`timeRequestGap`、`retryTimes`、`timeRetry`、`timeRetryMax`、`timeRequest`、`timeSyncInterval`、`useShowLog`):無效改用預設,經`rd`(`opt.debug`恰為`true`時警告,含讀取拋錯者,出口`opt.funLog`或`console.warn`,不含傳入之值);整數類以`rd.int`讀(iseint判定、數字字串轉數值、`-0`為0;與自寫版之轉換於16萬案逐值相同).
- 訊息`invalid <名稱>: must <規則>`,不帶輸入值;log與拒絕值不含網址(網址可能含帳密或權杖).
- **與K線函數之差異(刻意;路徑參數(含`opt.fdData`,W23)、同步間隔(W11)、opt本身與`opt.proxy`(W25)兩者相同)**:K線之`endpoint`、`symbol`等必要參數訊息為舊格式(`invalid endpoint`);`timeZone`非字串、`dayStart`無效、`useShowLog`非布林於K線靜默改用預設.
- 測試:`unit-funding` U3、U3b、U3c、U7b、U8b;`api-funding` F7、F7b、F13b、F13c、F14b.

### W23 組成儲存路徑之參數(單一判定,`src/checkPaths.mjs`)

- 呼叫端所給而組進讀寫路徑之值,於入口判定,無效即拒(async者reject、sync者throw),先於任何連網、建夾、寫檔、啟動計時器;訊息`invalid <名稱>: must <規則>`,不帶傳入之值.K線與資金費率之各入口共用同一判定,新增之入口或組成路徑之參數一律經此,不另寫判定.
- 判定與訊息只在wsemi`chkPath`(1.9.91起;`checkPathRoot`、`checkPathName`只把其回傳之說明字串轉為拋錯,不另寫判定).
- 路徑之一段(`checkPathName`,`chkPath(v, name, { segment: true })`):`name`、`type`(`saveData`、`syncData`、`saveFunding`、`syncFunding`、`readFunding`、`readGaps`)、`folder`(`readGaps`).依序:非空字串→不含NUL→`isFileName(v, { platform: 'win32', win32Strict: true })`(平台固定,各執行環境同一結果),即拒`/`、反斜線、`.`、`..`、控制字元、`<>:"|?*`(冒號含磁碟機代號,`'D:'`會使路徑離開根資料夾)、尾端點或空白、Windows保留裝置名(不分大小寫、含加副檔名者);不合格之訊息`invalid <名稱>: must be a single file or folder name (...)`.含`..`段者必含分隔字元,故由分隔字元之判定涵蓋;`a..b`、`..a`合格.
- 根資料夾(`checkPathRoot`,`chkPath(v, name)`:非空字串且不含NUL;可含分隔字元與`..`):`readFunding`、`readGaps`之`fdData`(必要參數),K線與資金費率之`opt.fdData`(`readFdData(rd)`,單一函數:`saveData`、`syncData`、`saveFunding`、`syncFunding`).處置(輸入檢測規格§11〈寫入或刪除目標之路徑opt比照〉):以`rd.strict`取值(只讀自有屬性、只讀一次),`undefined`與`null`視為未給而用`./data`;讀取拋錯拒`must be a non-empty string`;給了之值再經`checkPathRoot`出分層訊息(非字串或空字串、含NUL),不改用預設.
- 檢查之值即使用之值:`saveData`只讀`opt.fdData`一次,傳給`saveNative`與`aggregateData`之路徑.
- 不屬本規則:`symbol`、`endpoint`(只進請求)、`interval`(週期表白名單)、`dayStart`(進資料夾名前經`isday`,只收`YYYY-MM-DD`)、分段與月檔之tag(由時刻或檔名之正則得出).
- 盤點:`Grep "checkPathName\(|checkPathRoot\(|readFdData\(" src`:定義於`checkPaths.mjs`;呼叫於`saveData.mjs`(name、type、opt.fdData)、`syncData.mjs`(同)、`gaps.mjs`之`readGaps`(四參數)、`saveFunding.mjs`(`saveFunding`之name、type、opt.fdData;`readFunding`之三參數)、`syncFunding.mjs`(name、type、opt.fdData).`Grep "path\.(resolve|join)\(" src`:各組成處之參數皆來自上列已檢之值或程式常數.`Grep "chkPath\(|isFileName" src`只在`checkPaths.mjs`(`chkPath`).
- 測試:`unit-checkPaths` P1~P5(類別全集、窮舉短字串之落點不離根、各平台同一判定、`opt.fdData`之未給與無效、只讀自有屬性一次、opt非一般物件經`rd.strict`即拒)、P5b(訊息與`chkPath`逐字相同);`api-entrances` N1~N4、N2b(入口×參數×各類值、零副作用、`undefined`與`null`寫到`<工作目錄>/data`、合格值落點、只讀一次);`unit-gaps` U7;`unit-funding` U7b;`api-funding` F13b.

### W24 請求以Node內建fetch送出(`src/requestKlines.mjs`之`requestOnce`)

- 全套件之HTTP請求只經`requestOnce`之`fetch`(K線與資金費率共用);套件不依賴第三方HTTP用戶端.只做`GET`;任何HTTP狀態皆回傳回應而不拋(分類見W14);`timeRequest`以`AbortController`涵蓋自送出至收完本體.
- 網址:`new URL(endpoint)`;只支援`http`、`https`(其他協定`ERR_BAD_REQUEST`,無法解析`ERR_INVALID_URL`);`#`以後不送,端點既有之查詢字串保留並以`&`接上參數(`URLSearchParams`組,鍵序同參數物件;英數、`_`、`-`、`.`、非ASCII與1.0.81逐字相同,`: $ , ! ' ( ) ~`改為百分比編碼).
- 標頭:明給只有`Accept: application/json`;端點含帳密者百分比解碼(解不出者原樣)後以`Authorization: Basic`送出,網址不帶帳密(內建fetch不接受);轉址依fetch之預設跟隨(上限20次),跨來源時`Authorization`由fetch移除.
- 回應:`text()`(UTF-8、去BOM)後`JSON.parse`,解析失敗(含空本體)保留原字串、由`classifyResult`依形狀判`invalidResponse`;標頭以`headers.get()`讀,重複之`Retry-After`取第一個.回傳之回應為`{ status, headers, data, url }`;`url`為最終網址(`downloadData`之`url`訊息用之).
- 失敗:`err`只帶`{ code }`(不含網址或原生錯誤).代碼:本套件逾時中止`ERR_CANCELED`;收本體中途連線中斷`ERR_BAD_RESPONSE`;轉址過多`ERR_FR_TOO_MANY_REDIRECTS`;其餘取原生錯誤(`cause`)之字串code,再把`UND_ERR_SOCKET`對應`ECONNRESET`、`UND_ERR_CONNECT_TIMEOUT`、`UND_ERR_HEADERS_TIMEOUT`、`UND_ERR_BODY_TIMEOUT`對應`ETIMEDOUT`(歸`timeout`);無代碼`null`(無法解析之HTTP回應、fetch拒絕之保留埠).
- 已知與舊用戶端之差異:見README〈Breaking changes〉末項(連線10秒、標頭與本體各約300秒之上限;轉址20次;保留埠;`url`訊息不帶帳密).
- 盤點:`Grep "fetch\(" src`(只在`requestKlines.mjs`之`requestOnce`);`Grep "axios" src test package.json`(只剩`test/tools/parity.mjs`之比對基準說明,不得匯入).
- 測試:`api-http` H1~H8;`api-requestKlines` K1~K15;換用HTTP用戶端或升級Node而行為待核對時以`test/tools/parityHttp.mjs`(異常案矩陣)與`test/tools/parity.mjs --allow-client-headers`(成功路徑全矩陣)對基準版src對拍(基準版之依賴須可自該處解析).
- 寫入console之請求網址經遮罩,見W26.

### W25 opt本身與已移除之opt.proxy(`src/opts.mjs`之`getReader`、`getNetReader`)

- `opt`本身(`downloadData`、`saveData`、`syncData`、`getIntervalPlan`與資金費率五函數):`getReader(fn, opt)`取wsemi`getOptReader`之讀取函數(tag`w-dwdata-binance <函數名>`),依`rd.opt`判定:`undefined`與`null`(`'absent'`)視為未給;非一般物件(`'invalid'`:陣列、字串、數值、布林、函數、Map、Date、類別實例;判定同wsemi`isPlainObj`,依原型、不讀`Symbol.toStringTag`)或判型即拋錯(`'unreadable'`:已撤銷之Proxy)拒絕`invalid opt: must be a readable object`(與wsemi`rd.strict`對同一opt所拋者逐字相同).依輸入參數檢測規格V4(使用者裁示丙):十函數皆讀嚴格鍵(資料口徑、寫入目標,或安全相關之`opt.proxy`),此類opt由`rd.strict`拒之;於入口先拒,使opt本身之判定先於各鍵(訊息之先後不變).資金費率函數與`readFdData`之`rd.strict`本身亦拒(備援;變異M14存活為此).
- `opt.proxy`(送出請求之六函數:`downloadData`、`saveData`、`syncData`、`downloadFunding`、`saveFunding`、`syncFunding`;`getNetReader`):`rd.status('proxy')`非`'absent'`即拒——`undefined`與`null`視為未給;給了任何值(含`false`、空字串、`{}`、讀取拋錯)即拒絕`invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY`(不帶值;只讀自有屬性).`readFunding`、`aggregateFunding`、`getIntervalPlan`不送請求,不檢查此鍵(V7).代理為行程層級:`NODE_USE_ENV_PROXY=1`或`--use-env-proxy`加`HTTPS_PROXY`、`HTTP_PROXY`、`NO_PROXY`.
- 判定先於任何連網、建夾、寫檔、啟動計時器(async者reject、sync者throw),且先於讀取資料口徑與寫入目標之選項;套件內部傳給下層函數之opt不得帶`proxy`.
- K線函數(`downloadData`、`saveData`、`syncData`、`getIntervalPlan`)只以`rd`讀`opt.proxy`、`opt.fdData`、`opt.timeSyncInterval`;其餘之鍵仍以lodash`get`讀(繼承之鍵亦讀、同鍵可讀多次;見state〈已知缺口〉).
- 盤點:`Grep "getNetReader\(" src`(定義於`opts.mjs`,呼叫於上列六函數之入口);`Grep "getReader\(" src`(另含`intervals.mjs`之`getIntervalPlan`、`aggregateFunding.mjs`、`saveFunding.mjs`之`readFunding`);`Grep "getOptReader\(" src`(只在`opts.mjs`之`getReader`);`Grep "isPlainObject|checkOpt|checkNetOpt" src`為0;`Grep "proxy" src`(只在`opts.mjs`之判定與各JSDoc).
- 測試:`api-entrances` N7~N9(入口×值之全表、零副作用、`undefined`與`null`照常);`api-http` H9(子行程經本機假代理);`unit-funding` U3c(含與wsemi`rd.strict`之訊息逐字相同、`arguments`物件、繼承之鍵不讀).

### W26 寫入console之請求網址經遮罩(主控裁定;`src/maskRequestUrl.mjs`,依跨套件規格〈診斷輸出與遮罩〉D1、D3)

- 凡把請求網址寫入console或其他紀錄之處,一律經`maskRequestUrl`.現有站點只有`downloadDataDetail`之`url`訊息(`downloadData`、`saveData`、`syncData`取不到數據時;網址為曾取得2xx回應之最終網址,未取得者空白);資金費率函數之訊息不帶網址(W17、W22),回傳值、`failed[]`、拒絕值與`_gaps.json`不含網址.完整網址照常顯示(不改回空白);帳密不插回.
- 遮罩函數用wsemi之`maskDiagText`(單一實作),本套件只宣告查詢字串之樣式(`QUERY_PATTERNS`):
  - 其內建樣式(網址帳密、`password`、`passwd`、`pwd`、`secret`、`token`、`authorization`、`api_key`、`apikey`、`api-key`、`x-api-key`之鍵值對、Bearer)照用,不關閉(路徑內之鍵值對靠它).
  - 宣告之樣式作用於第一個`?`起、以`?`、`&`、`;`分隔之各段:①名稱=值(值含`=`以外之字元)而名稱不**恰為**`symbol`、`interval`、`startTime`、`endTime`、`limit`者(含大小寫不同、百分比編碼之名稱)遮其值(名稱保留);②沒有值之段(沒有`=`,或`=`之後只有`=`——整段即權杖而帶base64補位者,名稱部分即權杖)整段遮罩.
- **何以未列名者一律遮罩,而非列舉秘密鍵名**(依主控原則〈預設拒絕〉):端點自帶與轉址帶入之參數名稱無法列舉(`signature`、`key`、`sig`、各家簽章網址之參數、百分比編碼之名稱);`maskDiagText`之內建鍵名與`getDiagSecrets`之查詢鍵名皆不含`signature`與單獨之`key`.代價:端點自帶之非秘密參數亦顯示為`***`.
- **未採之函數**:`maskDiagUrl`只回`scheme://***`(用於回顯連線字串),自組參數無法照常可讀;`maskDiagErr`供對外錯誤值(本處是診斷輸出之字串);`getDiagSecrets`之`urls`來源會把端點整串列為秘密,主機與路徑一併消失.
- 本套件自組之查詢參數名稱新增時,須列入`maskRequestUrl.mjs`之`SELF_PARAMS`.
- 已知限制:路徑內之權杖(非鍵值對形式)不遮;主機名稱以`token`、`secret`等結尾且帶埠號者,內建鍵值對樣式會把其後內容一併遮掉(多遮);超過20000字元之網址截短.
- 盤點:`Grep "console\.log\('url'" src`(註解行除外,每處引數皆為`maskRequestUrl(...)`);`Grep "response\.url|res\.url" src`(最終網址之讀取處只有`requestKlines.mjs`之回傳與`downloadData.mjs`之取值);`Grep "requestKlines\(|requestRows\(" src`逐一核對各呼叫之查詢參數名稱皆列於`SELF_PARAMS`.
- 測試:`api-http` H8、H10(鍵名與大小寫、形狀、路徑、帳密、轉址、自組參數可讀、請求不受影響)、H11(六個送請求函數×七種回應,console各列不含秘密值)、H12(跨套件規格D5:wsemi共用語料`_diagCases`之固定秘密置於本套件之呼叫路徑).

## 站點與判準總表(盤點)

| 項 | 指令 | 預期 |
|---|---|---|
| 週期表之使用 | `Grep "getIntervals\(" src` | `intervals.mjs`(定義與計畫)、`saveData.mjs`(`saveNative`取表)、`aggregateData.mjs`(取分段長) |
| 取得方式之判定 | `Grep "getIntervalPlan\(" src` | `saveData.mjs`、`syncData.mjs`、`WDwdataBinace.mjs`(匯出) |
| 舊訊息殘留 | `Grep "invalid interval\[" src test` | 0 |
| 對週期表以`in`判定 | `Grep "haskey" src` | 0 |
| 請求之站點 | `Grep "fetch\(" src` | 只在`requestKlines.mjs`(`requestOnce`;K線與資金費率共用;W24) |
| 請求網址之輸出 | `Grep "maskRequestUrl\(" src` 與 `Grep "console\.log\('url'" src` | 定義於`maskRequestUrl.mjs`,呼叫只在`downloadData.mjs`之`url`訊息;`url`訊息之引數皆經它(W26) |
| 第三方HTTP用戶端之殘留 | `Grep "from 'axios'" src test` 與 `package.json`之dependencies | 0 |
| opt本身與opt.proxy之判定 | `Grep "getNetReader\(\|getReader\(" src` | 見W25之站點全集;`Grep "checkOpt\|checkNetOpt\|isPlainObject" src`為0 |
| 重試之等待 | `Grep "timers.sleep\|delay\(" src` | `timers.sleep`只在`requestKlines.mjs`之重試與`downloadFunding.mjs`之`paceRequest`(W18);`delay(100)`只在`KLINE_SHAPE.afterOk`(K線之2xx回應後) |
| 回應之形狀 | `Grep "requestRows\(\|KLINE_SHAPE\|isFundingData" src` | `requestRows`定義於`requestKlines.mjs`,呼叫者為`requestKlines`(`KLINE_SHAPE`)與`downloadFunding.mjs`之`fetchFundingRows` |
| 資金費率之資料夾 | `Grep "FUNDING_FOLDER" src` | `saveFunding.mjs`(定義、`saveFunding`、`readFunding`) |
| 資金費率之參數檢測 | `Grep "readRunOpts\(\|readTimeZone\(\|readDayStart\(" src` | `fundingCommon.mjs`(定義)、五個資金費率函數之入口;執行參數只經`readRunOpts`(`rd.int`);`Grep "readStrict\|getIntReader" src`為0 |
| 組成路徑之參數 | `Grep "checkPathName\(\|checkPathRoot\(\|readFdData\(" src` | 見W23之站點全集(六個公開入口與`readFdData`);`Grep "readKlineFdData\|single folder name" src test`為0;舊格式之`invalid name`、`invalid type`為0 |
| 同步間隔之判定 | `Grep "readTimeSyncInterval\(" src` | `opts.mjs`(定義)、`syncData.mjs`、`fundingCommon.mjs`(`syncFunding`用) |
| 刪除檔案之站點 | `Grep "unlinkSync" src` | `gaps.mjs`(紀錄檔與暫存檔)、`saveFunding.mjs`(暫存檔、W19之不合格且無筆之月檔) |
| 紀錄檔之讀寫 | `Grep "openGapStore\|parseGapFile\|_gaps.json\|GAP_FILE" src` | `gaps.mjs`(定義)、`saveData.mjs`(開啟、更新、重置、存檔)、`aggregateData.mjs`(只讀) |
| 舊制每段一檔之殘留 | `Grep "readSidecar\|writeSidecar\|fpGapOf\|listGaps\|\.gaps\.json" src` | 0 |
| 新選項之檢測 | `Grep "readIntOpt" src` | `opts.mjs`(定義)、`requestKlines.mjs`(K線之執行參數,無效改用預設)、`gaps.mjs`(`noDataTimes`與`timeNoData`無效即拋) |

## 破壞性變更紀錄

- 參數檢測改用wsemi 1.9.91之共用函數(第789項,相對1.0.82;W21、W22、W23、W25):見README〈Breaking changes〉末項——opt本身非一般物件之訊息`must be an object`改`must be a readable object`且改依原型判定(`arguments`物件、模組命名空間物件改為接受);路徑之一段之訊息改`must be a single file or folder name (...)`;資金費率之選項與K線之`opt.proxy`、`opt.fdData`、`opt.timeSyncInterval`只讀自有屬性;`aggregateFunding`之`records`各筆須為一般物件;`opt.debug`時執行參數讀取拋錯亦警告.合法值之行為不變(整數讀取之轉換以16萬案對拍0差異).
- HTTP改用內建fetch、opt收嚴(相對1.0.81;W24、W25):見README〈Breaking changes〉末項(分套件進入點`dist`與直接匯入`src/`兩種使用端)——移除`axios`依賴;`opt.proxy`給了即拒(原忽略);`downloadData`、`saveData`、`syncData`、`getIntervalPlan`之`opt`非一般物件即拒(原靜默用預設);`dist`使用端:`User-Agent`、`Accept`改變,`url`訊息由空改為經遮罩之網址(W26),`ERR_NETWORK`改具體代碼;`src`使用端另:環境代理須`NODE_USE_ENV_PROXY=1`或`--use-env-proxy`、其餘標頭預設值、連線與回應之等待上限、轉址次數、保留埠、`url`訊息經遮罩(不帶帳密,自組參數以外之查詢值為`***`;W26).合法值之K線之查詢字串、檔案、console(取得數據者)、回傳不變(`parity.mjs --allow-client-headers`;對`src`與`dist`之墊片皆對拍).
- 資金費率(Gitea #252,W17~W22):只新增函數與匯出(`requestKlines.mjs`匯出`FETCH_OPTS`、`requestRows`、`isKlineData`,`classifyResult`多一個可省略之參數;`aggregateData.mjs`匯出`decSum`;`WDwdataBinace()`多5個函數),既有函數之行為不因新增而改.
- 路徑參數收嚴與同步間隔(同為Gitea #252之版,相對1.0.80;W23、W11):見README〈Breaking changes〉末項——`name`、`type`、`readGaps`之`folder`須為單一資料夾名;`saveData`、`syncData`之`opt.fdData`給了而無效(非字串、空字串、含NUL、讀取拋錯;原非字串與空字串改用`./data`)即拒,`readGaps`之`fdData`含NUL即拒;K線函數該等參數之訊息改為`invalid <名稱>: must ...`;`syncData`之`timeSyncInterval`判定同`syncFunding`(超過2147483647、十六進位、二進位、八進位與遺失精度之字串改用預設).合法值之請求、檔案、console、回傳不變(`test/tools/parity.mjs`).
- 本次(相對1.0.59):見README〈Breaking changes〉——`aggregateFrom`預設一律`'auto'`、不支援之週期鍵之訊息、無效時區之拋錯時機、`syncData`建立時即檢查.
- 重試與缺根之標註(相對1.0.61):見README〈Breaking changes〉末項——請求失敗時之重試與逾時(含公開之`downloadData`)、2xx非陣列之重試與每次各印一行、失敗訊息之格式、418/429/403與連續連線層失敗後停止、有缺根之資料夾之紀錄檔`_gaps.json`(每資料夾一個)與`'pending'`、回傳之`failed`與`gaps`、標註後不再請求、`aggregate.missing`之成因、基底第一段失敗之目標根改為列入、新選項之檢測(`noDataTimes`與`timeNoData`無效即拋,其餘無效改用預設,數字字串轉數值).
