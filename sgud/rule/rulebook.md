# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

本檔之規則源自使用端之需求(Gitea #183:新增週期鍵與依指定時區之界線合併),規格見`README.md`〈Intervals and day boundary〉與`src/intervals.mjs`、`src/saveData.mjs`之JSDoc;W17~W22源自使用端之需求(Gitea #252:資金費率歷史之下載、落檔與續抓、依週期彙整),規格見`README.md`〈Funding rate history〉與`src/downloadFunding.mjs`、`src/saveFunding.mjs`、`src/syncFunding.mjs`、`src/aggregateFunding.mjs`、`src/fundingCommon.mjs`之JSDoc;參數檢測與診斷輸出依跨套件規格〈輸入參數之檢測機制〉〈診斷輸出與遮罩〉(W22、W26);W27~W33源自使用端之需求(Gitea #270:幣安USDⓈ-M合約之metrics歷史,持倉量與多空比之長歷史,公開資料檔之日檔之下載、落檔與續抓、依週期彙整;W33為主控要求之月檔存檔之單一實作),規格見`README.md`〈Futures metrics history〉與`src/readZip.mjs`、`src/downloadMetrics.mjs`、`src/saveMetrics.mjs`、`src/syncMetrics.mjs`、`src/aggregateMetrics.mjs`、`src/monthStore.mjs`之JSDoc.測試之執行:`npm test`;單檔:`npx mocha --no-parallel test/<檔> --timeout 180000`.

## 軸

- **週期鍵**(13):`1m`,`3m`,`5m`,`15m`,`30m`,`1hr`,`2hr`,`4hr`,`6hr`,`8hr`,`12hr`,`1day`,`1week`.既有六鍵=`1m`,`5m`,`15m`,`30m`,`1hr`,`4hr`.
- **取得方式**(`opt.aggregateFrom`):`'auto'`(預設,`undefined`與`null`視為未給)、`'none'`、基底週期鍵.
- **時區偏移**:期間(`dayStart`前1天至現在後366天)內之偏移集合:單一偏移(整點、半點、45分)、多偏移(日光節約或歷史改偏移)、無效(非IANA名、小於30分、非整分鐘).
- **輸出**:直接下載(資料夾`<週期鍵>`)、合併(資料夾`<週期鍵>_tz<±HHMM>_d<dayStart>_from<基底>`,基底`<基底>_tz<±HHMM>_d<dayStart>`).
- **下游可見之差異**:請求(送交易所之週期與區間)、資料夾與檔名、檔案內容與修改時間、回傳值、拋錯訊息與時機.
- **資金費率**(W17~W22):每頁之回應(合格、空頁、恰為`limit`之滿頁、同一時刻之兩種費率種類、不合格之形狀、各HTTP類別與停止)×失敗之頁(首頁、中間之頁)×呼叫之並行(單一、同行程同時多個)×已存之狀態(無、合格、最新月檔不合格、較新之不合格月檔、寫檔失敗、刪除失敗、變更時區、同時進行之另一次呼叫)×時區(台北、UTC、固定偏移字串、半點偏移、日光節約)×結算之間隔(8、4、3、1小時,晚數毫秒;特別資金費率晚3毫秒、晚1秒、同一毫秒)×參數(一般參數、opt本身、資料口徑與寫入目標之opt、執行參數)×無效形態(未給、型別錯、空、NUL、讀取即拋錯).

- **metrics**(W27~W32):日檔之回應(合格、404無檔、非zip、zip之結構與CRC與長度與上限、CSV之表頭與欄數與引號、時刻之格式與日內、交易對、數值(空值""與空欄、0E-8、指數、非有限數)、內容相同之重複列、同時刻而值不同、未排序、缺列、各HTTP類別與停止)×請求之日(起訖所在之UTC日、現在之前一日之上限、日中之區間、未來)×失敗之日(首日、中間之日)×呼叫之並行(單一、同行程同時多個、與資金費率同時)×已存之狀態(無、合格、最新月檔不合格、較新之不合格月檔、較舊之不合格月檔、寫檔失敗、變更時區)×時區(台北、UTC、固定偏移字串、半點偏移、日光節約)×參數(一般參數、opt本身、資料口徑與寫入目標之opt、執行參數)×無效形態(未給、型別錯、空、NUL、讀取即拋錯).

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
- 每段一次嘗試 = 最多 1 + `retryTimes`(預設3)次請求;第i次重試前等`timeRetry × 3^(i−1)`毫秒(預設1、3、9秒),每次不超過`timeRetryMax`(預設60000);429附`Retry-After`且不超過上限時依之.
- `Retry-After`之判讀只在`src/retryAfter.mjs`之`parseRetryAfter(v)`(RFC 9110 §10.2.3、§5.6.7之文法,名稱區分大小寫):非負整數秒,或HTTP日期之IMF-fixdate、rfc850-date(兩位數年超過現在50年以上者取上一世紀)、asctime-date,皆為UTC;日期須存在(wsemi`istime`),秒可為60;過去之日期為0.重複之標頭(`Headers`以`, `串接)只看第一項.其餘(負數、小數、夾帶文字、不存在之日期、首項不合文法)回`null`,依退避等待,**不改看第二項**、不以`Date.parse`代替文法(原生解析把`-5`、`abc 5`當成過去之日期而立即重試,把2月30日進位).盤點:`Grep "retry-after" src`只在`requestKlines.mjs`之`classifyResult`;`Grep "parseRetryAfter" src`:定義於`retryAfter.mjs`,呼叫於`requestKlines.mjs`.
- 重試之情形:連線錯誤、逾時、HTTP 5xx、429、403、HTTP 2xx而回應非陣列;不重試:400、其餘4xx、418.
- 停止本次執行之後續請求(未處理之段列入`failed`,`attempts: 0`,不算觀察):418;429之`Retry-After`超過上限或用盡重試;403用盡重試;連續`netFailTimes`(預設3,0為不停止)段皆為連線層失敗(連線錯誤、逾時),其間有其他結果之段則重新計數.
- 單一請求自送出至收完回應超過`timeRequest`(預設30000)即中止(原無逾時、可永久卡住).
- 請求成功時不多送請求、不多等待、不多印;等待一律經`src/timers.mjs`之`sleep`(測試注入以記錄而不真的等).
- 新選項之檢測(經wsemi`getOptReader`之讀取函數`rd`,逐鍵之三句判定見W40;`requestKlines.mjs`之`readFetchOpts(rd)`、`gaps.mjs`之`readGapOpts(rd)`,`getFetchOpts(opt)`、`getGapOpts(opt)`為只含opt之包裝;整數類以`iseint`判定):`undefined`與`null`視為未給(用預設);整數類接受數字字串並轉為數值後使用(K7、K4:`'3'`即3),非整數、`Infinity`、`NaN`、`'0x10'`、布林、物件、超出安全整數或範圍者無效.範圍:次數(`retryTimes`、`netFailTimes`)為`use: 'count'`(0~4294967295),計時毫秒(`timeRetry`、`timeRetryMax`、`timeRequest`)為`use: 'timer'`(0~2147483647,`timeRequest`須≥1;超過者`setTimeout`會改以1毫秒觸發),`noDataTimes`須≥1(安全整數,以極大之次數表示「不標註」為合法用法),`timeNoData`須≥0(安全整數).
  - **給了而無效即拋**`invalid opt.<名稱>: must be <種類>`(不帶輸入值;V17先於任何連網、建夾、寫檔;`saveData`為reject、`syncData`於建立時同步拋、未啟動計時器):`noDataTimes`、`timeNoData`——決定何時永久標註為缺根、之後不再抓,改用預設會使資料靜默缺漏(決定資料口徑之opt,規格§11).
  - **給了而無效改用預設(不拋)**(K3):`retryTimes`、`timeRetry`、`timeRetryMax`、`timeRequest`、`netFailTimes`(執行參數,含公開之`downloadData`)、`timeGrace`、`timeBudget`(`saveData`、`syncData`、`checkDataComplete`:0~2147483647之整數,`Infinity`不得使分段永遠被判為未收棒而每次重抓,故不接受而用預設;改前以`isp0int`收`Infinity`、`'0x10'`(16)與超過上限者).
  - `useResetGaps`:只有`true`為啟用,其餘值視為未給(不拋).
- 測試:`api-requestKlines` K1~K13、K17~K19(`Retry-After`:不合文法、多值只看第一項、合格之各寫法與上限);`api-hostTimeZone` HT13;`api-saveDataGaps` S4、S11、S12、S14、S17、S18、S23;`api-saveData` I7、I7b、I10;`unit-gaps` U6.

### W14 每次嘗試之分類

- 應有之根 = 分段請求起訖(同`downloadData`之`startTime`、`endTime`)內之UTC原生格點(`1week`加4天錨點),且名目收棒加`timeGrace`不晚於該次請求前之時刻(恰等於者計入);不以`dataNum`判定.
- 已取得之根 = 該次回應之各根 ∪ 嘗試後分段檔之各根;應有而未取得者依該次嘗試分類:2xx陣列(含空陣列) ⇒ 有效觀察(`missing`);4xx/5xx(400、403、418、429除外)且同一K線端點於本次執行對別的分段回過2xx陣列 ⇒ 有效觀察(`httpError`);其餘(連線錯誤、逾時、400、403、418、429、2xx而非陣列、3xx等其餘非2xx、本次無任何2xx陣列回應之4xx/5xx) ⇒ 不算觀察.不以其他端點(如時間端點)補認可達:只下載單一分段而該段回錯誤、或端點路徑有誤而一律404,皆不計.
- 每次執行每根至多1次有效觀察(每段每次執行只嘗試一次).
- 測試:`api-saveDataGaps` S8、S8x、S9、S10、S19;`unit-gaps` U1;`api-requestKlines` K9.

### W15 標註、紀錄檔、完整性、手動重置

- 標註(於有效觀察之當下判定):有效觀察 ≥ `noDataTimes`(預設3),且首次與最近一次有效觀察相隔 ≥ `timeNoData`(預設604800000;依主機時鐘,向前跳會提早標註).不算觀察只累計`uncounted`,不改次數與時刻;已標註者不再累計;任何一次取得該根即刪除其紀錄.
- 紀錄檔**每資料夾一個**`_gaps.json`(與分段CSV同夾;分段只讀`.csv`,故紀錄檔與暫存檔`_gaps.json.<pid>-<時間36進位>-<隨機>.tmp`(wsemi`fsWriteTextAtomic`之暫存名;改前為`_gaps.json.<pid>.tmp`)不會被當成分段;合併時只在基底資料夾):`{ v: 1, interval, timeZone, ranges: [{ tag, from, to, n, state, validCount, firstValid, lastValid, lastKind, lastHttpStatus, lastCode, uncounted, lastUncountedKind, markedAt }] }`;各範圍帶所屬分段`tag`,同一分段內連續且紀錄相同之根合併為一個範圍(跨分段不合併),檔內每範圍一列;依`tag`與起點排序;無任何`pending`與`nodata`時不存在(清空即刪檔).
- 讀寫(`src/gaps.mjs`之`openGapStore`):**每次執行讀一次**(檔不存在時不讀;讀不到檔者(W43)拋`failed to read the gap record file`,先於任何連網,不當成無紀錄或不合格;`saveData`讀入後交給`aggregateData`共用,不重讀)、**有變動才寫**(未更動不寫、不改修改時間),寫入為`chkFsResult(fsWriteTextAtomic(fp, text), 'failed to write the gap record file')`(先寫同夾暫存檔再改名,占用類錯誤有界重試,W37)、刪除為`chkFsResult(fsDeleteFileSafe(fp), 'failed to delete the gap record file')`(須清空而讀不到該檔之狀態者拋同一訊息,待寫之標記保留,下次`save`補做;W43);只在需要逐根更新之分段才展開範圍,其餘分段之範圍(含時間字串)原樣保留;寫入失敗印`can not save file`而不中斷(回傳之`gaps`為記憶體中之本次紀錄;紀錄檔為快取性質,不使`saveData`拒絕,與分段檔不同).
- 讀取時逐範圍檢查:檔頭`v`為1、`interval`為週期表之鍵、`timeZone`非空字串、`ranges`為非空陣列(給了呼叫端之週期鍵與時區者,檔頭須相符,不符即整檔視為無紀錄);`tag`為14位數字;`state`、`validCount`(1以上)與`uncounted`(0以上)為整數且不超過上限(10^9)、`firstValid`與`lastValid`可解析、`markedAt`於`nodata`時可解析而於`pending`時為`null`、`lastKind`、`lastHttpStatus`、`lastCode`、`lastUncountedKind`之型別;自`from`起之`n`根皆於原生格線上且於該`tag`分段之請求起訖內(以算術判定,`n`過大即不合格,不逐根展開;有日光節約之時區之直接下載,分段之界線為線性之牆鐘字串,跨回撥之分段實際比名目長1小時,故上界容許2小時餘裕)、`to`與`from`、`n`一致(`n`為1而`to`與`from`為同一字串者免再解析,`n`大於1而`to`與`from`同字串者不合格)、全檔各範圍之根不重疊(含不同`tag`解析為同一時刻者)、檔案不超過64MiB、大括號之數量不遠多於合法範圍之可能數量(`JSON.parse`前先擋下以空物件灌滿之巨檔,免得建出數千萬個物件);不合格者整檔視為無紀錄(不拋錯、不提早標註),下次更新時以正確內容覆蓋(無紀錄則刪除);`readGaps`於不合格時回空陣列(讀不到者拋錯,W16、W43).
  - **檔案上限64MiB之理由**:粒度由每段一檔改為每資料夾一檔後,大小隨有缺根之分段數增加;每範圍約300~350位元組,每個有缺根之分段至少一個範圍.最壞情形為最小週期`1m`(每段1小時)自2017年至今約8萬個分段全為上市前,每段一個範圍約27MB;取其2倍餘,使合法之檔不致被拒而丟失累計(丟失即須重新觀察至少7天),同時令損毀之巨檔不被讀入.
- 完整性(只在紀錄中有該分段時生效):有`pending` ⇒ `'pending'`(每次執行重抓);只有`nodata` ⇒ 分段檔之筆數 = 應有之根 − 已標註之根且末根已定稿即完整;整段皆已標註者無分段檔亦完整.
- 手動重置:刪除紀錄檔,或`useResetGaps: true`(本次先刪**期間內各分段之範圍**並寫入,期間外之分段之範圍不動;乾跑不刪;`syncData`不透傳).`useResetGaps`只有`true`為啟用.標註後不定期重新確認.
- 更新紀錄時(`updateGaps`)讀不到分段檔者,該段本次不更新紀錄(不得以空集合把既有各根登錄為缺根),其餘分段照常(W37、W43).
- 測試:`api-saveDataGaps` S1~S7、S10、S14、S16、S20、S22、S24~S27b;`unit-gaps` U2~U11、U14、U15、U17、U18、C5、C6;`api-saveData` I8.

### W16 回傳與合併之成因

- `saveData`另於非空時含`failed: [{ tag, ts, te, kind, httpStatus, code, attempts, counted }]`與`gaps: [{ tag, from, to, n, state, ... }]`(期間內各段之紀錄,不只本次;期間外之分段之範圍不列);`items[].reason`另有`'pending'`;合併時兩者為基底之值.
- `readGaps(fdData, name, type, folder)`(亦掛於`WDwdataBinance()`):讀該資料夾之`_gaps.json`;不連網、不寫檔、不限期間.空陣列只表示無紀錄(資料夾或檔不存在、檔不合格);讀不到檔者拋`failed to read the gap record file`(W43).
- `aggregate.missing`之`'gap'`元素,於缺之基底根有紀錄或其分段本次請求失敗時另含`cause`(最嚴者:`unobserved` > `unknown` > `pending` > `nodata`)、`causes`(各成因之根數),含`pending`者另含`validCount`(最少)、`firstValid`(最早);缺之基底根全為`unknown`時不附(同1.0.61).成因:有紀錄者依其狀態,否則基底分段本次請求失敗者為`unobserved`,其餘為`unknown`.其餘`reason`之元素不變.
- 修正:基底第一段請求失敗時其目標根原被當成上市前而不列;現缺之基底根所在之分段於本次`failed`者即列入(不論該失敗是否為有效觀察,故5xx而已有`pending`紀錄者亦列入),真正上市前(未失敗)之`pending`、`nodata`照舊不列.
- `aggregateData`未給`gapStore`而自行開啟紀錄者,讀不到同樣拋出(W43).
- 測試:`api-saveDataGaps` S1、S2、S8、S11、S13、S15、S19;`unit-gaps` C1~C4、C7、U7、U16;`unit-aggregateData` A1;`api-saveDataAggregate` G9、G10.

### W17 資金費率之下載(`downloadFunding`;回應之形狀與K線之分類不變)

- 資金費率端點(幣安`GET /fapi/v1/fundingRate`)之回應為物件之陣列,不是K線:結算之間隔不固定(8、4、1小時,切換時另有3小時等)、結算時刻常晚於整點數毫秒,股票類永續另有特別資金費率(`rateType: 'Special'`,股利調整),晚於一般者數毫秒至約1秒——故不以筆數或W14/W15之缺根判定完整.
- 請求之形狀(`src/requestKlines.mjs`):`requestRows(endpoint, params, fo, ctx, hooks, shape)`為共用之重試迴圈,`shape = { isData(data, params), afterOk(), send(request), body }`;`send`選填,給了則**每次請求(含重試)**經它送出(供節制頻率),未給直接送出;`body`選填,`'buffer'`時回應之內容為原始位元組(Buffer;W28之zip),未給同既有(文字經`JSON.parse`);`params`為空物件時網址不另接任何字元(W28以網址指定檔案;K線與資金費率之參數恆非空,行為不變);`requestKlines`=`requestRows`配`KLINE_SHAPE`(`isKlineData`:陣列且各列皆為陣列;`afterOk`:`delay(100)`;無`send`),非`async`、回傳同一個Promise;`classifyResult(rr, isData = isKlineData)`.**K線之行為逐位不變**(請求、檔案、console、回傳;以`test/tools/parity.mjs`對一般化前之版本對拍,工具先以`--mutate`驗過).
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

- 資料夾`<fdData>/<name>/<type>/fundingRate/`:不是週期鍵、亦非合併之資料夾名,故與K線各資料夾不共用(W8).每月(依`opt.timeZone`)一檔`YYYYMM01000000.csv`,每列`時間字串, 毫秒, 費率, 標記價格, 費率種類`(費率與標記價格為交易所之原字串);原子寫入(`<檔>.<pid>.tmp`再改名);無新筆之月不寫;無任何筆不建夾.
- 月檔之檢查(`parseFundingFile`):檔名為月首tag(月01~12)、不超過8MiB、至少1列;每列5欄之格式;毫秒不遞減(同一毫秒之費率種類相異)且皆在該月內;首末列之時間字串與毫秒依`timeZone`相符.
- 續抓:由新到舊找第一個合格之月檔,自其末筆之時刻(含)請求至現在(無者自`dayStart`之00:00起);各筆依月分組,由舊到新逐月併入:**寫入前重讀該月檔**,只加既有者所無之筆(時刻+費率種類),依時刻排序(同時刻既有在前)——同時進行之另一次呼叫已寫入之筆不被刪去.
- 完整性(取代W14/W15):各頁不遞減且在起訖內、首頁自已存之末筆時刻起、下一頁自前頁末筆時刻起、某頁不足`limit`即取完(`complete: true`).任一頁失敗:已取得之頁照存、`complete: false`、`failed: [{ ts, te, kind, httpStatus, code, attempts, page }]`;寫檔失敗:該月及其後之月不寫、`kind: 'saveError'`.
- 不合格之月檔:比合格之最新月檔新者視為不存在(重抓覆寫).刪除只在**本次取完、全部寫成、取得至少1筆(交易所確有回答此交易對)、該月整月在請求起點之後、該月無任何筆、且刪除前重讀仍不合格**時;較舊者不檢查(`readFunding`讀到即拋).變更`timeZone`者既有月檔皆不合格,自`dayStart`重抓覆寫,早於起點之月檔不動.
- 讀不到之月檔(W43)不是不合格:掃描續抓起點時讀不到月檔或其資料夾,`saveFunding`以固定訊息reject,先於任何連網;併入前重讀失敗同寫檔失敗(不寫該月與其後之月);刪除前重讀失敗者不刪.
- **與W15之關係**:不使用`_gaps.json`、無`noDataTimes`/`timeNoData`/`useResetGaps`(資金費率之「沒有」無法與「尚未結算」「間隔改變」區分).手動重置:刪除資料夾,或刪除自某月起之全部月檔.
- 回傳`{ fd, timeFrom, timeLast, added, segments: [{ tag, n, added }], complete }`,未取完時另含`failed`;`timeFrom`為本次請求之起點(含).
- 月檔之檢查流程、續抓之掃描、併入、原子寫入、寫檔失敗與不合格月檔之刪除為`src/monthStore.mjs`之單一實作(W33);`saveFunding.mjs`只定資金費率之格式與識別鍵(`FUNDING_STORE`).
- 測試:`unit-funding` U4~U6;`api-funding` F8~F13、F9b、F9c、F10b、F11b、F11c、F17.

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
- **與K線函數之差異(刻意)**有三項:K線之`endpoint`、`symbol`等必要參數訊息為舊格式(`invalid endpoint`);K線之`endpoint`只檢非空字串(無法送出者歸連線層失敗),不經`isHttpUrl`;K線`downloadData`之`timeStart`、`timeEnd`另收dayjs可解析之寬鬆寫法(W38),且不檢兩者之先後.其餘兩者相同:路徑參數(含`opt.fdData`,W23)、同步間隔(W11)、opt本身與`opt.proxy`(W25),以及`timeZone`非字串與`dayStart`無效即拒、`useShowLog`非布林取預設(W40).
- 盤點:`Grep "isHttpUrl\(" src`只在`fundingCommon.mjs`之`checkEndpoint`.
- 測試:`unit-funding` U3、U3b、U3c、U7b、U8b;`api-metrics` M5b;`api-funding` F7、F7c、F7b、F13b、F13c、F14b.

### W23 組成儲存路徑之參數(單一判定,`src/checkPaths.mjs`)

- 呼叫端所給而組進讀寫路徑之值,於入口判定,無效即拒(async者reject、sync者throw),先於任何連網、建夾、寫檔、啟動計時器;訊息`invalid <名稱>: must <規則>`,不帶傳入之值.K線與資金費率之各入口共用同一判定,新增之入口或組成路徑之參數一律經此,不另寫判定.
- 判定與訊息只在wsemi`chkPath`(1.9.91起;`checkPathRoot`、`checkPathName`只把其回傳之說明字串轉為拋錯,不另寫判定).
- 路徑之一段(`checkPathName`,`chkPath(v, name, { segment: true })`):`name`、`type`(`saveData`、`syncData`、`saveFunding`、`syncFunding`、`readFunding`、`readGaps`)、`folder`(`readGaps`).依序:非空字串→不含NUL→`isFileName(v, { platform: 'win32', win32Strict: true })`(平台固定,各執行環境同一結果),即拒`/`、反斜線、`.`、`..`、控制字元、`<>:"|?*`(冒號含磁碟機代號,`'D:'`會使路徑離開根資料夾)、尾端點或空白、Windows保留裝置名(不分大小寫、含加副檔名者);不合格之訊息`invalid <名稱>: must be a single file or folder name (...)`.含`..`段者必含分隔字元,故由分隔字元之判定涵蓋;`a..b`、`..a`合格.
- 根資料夾(`checkPathRoot`,`chkPath(v, name, { nonBlank: true })`:非空字串、不全為空白(`'   '`會建出以空白命名之資料夾,第一輪BN10)且不含NUL;可含分隔字元與`..`):`readFunding`、`readGaps`之`fdData`(必要參數),K線與資金費率之`opt.fdData`(`readFdData(rd)`,單一函數:`saveData`、`syncData`、`saveFunding`、`syncFunding`).處置(輸入檢測規格§11〈寫入或刪除目標之路徑opt比照〉):以wsemi之`rd.strictPath('fdData', './data', { nonBlank: true })`取值與判定(只讀自有屬性、只讀一次;判定與訊息同`checkPathRoot`,皆為`chkPath`),`undefined`與`null`視為未給而用`./data`;讀取拋錯拒`must be a non-empty string`;給了而無效(非字串或空字串、全為空白、含NUL)即拒,不改用預設.
- 檢查之值即使用之值:`saveData`只讀`opt.fdData`一次,傳給`saveNative`與`aggregateData`之路徑.
- 不屬本規則:`symbol`、`endpoint`(只進請求)、`interval`(週期表白名單)、`dayStart`(進資料夾名前經`isDayStart`,只收`YYYY-MM-DD`)、分段與月檔之tag(由時刻或檔名之正則得出).
- 盤點:`Grep "checkPathName\(|checkPathRoot\(|readFdData\(" src`:定義於`checkPaths.mjs`;呼叫於`saveData.mjs`(name、type、opt.fdData)、`syncData.mjs`(同)、`gaps.mjs`之`readGaps`(四參數)、`saveFunding.mjs`(`saveFunding`之name、type、opt.fdData;`readFunding`之三參數)、`syncFunding.mjs`(name、type、opt.fdData).`Grep "path\.(resolve|join)\(" src`:各組成處之參數皆來自上列已檢之值或程式常數.`Grep "chkPath\(|isFileName" src`只在`checkPaths.mjs`(`chkPath`).
- 測試:`unit-checkPaths` P1~P5(類別全集、窮舉短字串之落點不離根、各平台同一判定、`opt.fdData`之未給與無效、只讀自有屬性一次、opt非一般物件經`rd.strict`即拒)、P5b(訊息與`chkPath`逐字相同);`api-entrances` N1~N4、N2b(入口×參數×各類值、零副作用、`undefined`與`null`寫到`<工作目錄>/data`、合格值落點、只讀一次);`unit-gaps` U7;`unit-funding` U7b;`api-funding` F13b.

### W24 請求以Node內建fetch送出(`src/requestKlines.mjs`之`requestOnce`)

- 全套件之HTTP請求只經`requestOnce`之`fetch`(K線與資金費率共用);套件不依賴第三方HTTP用戶端.只做`GET`;任何HTTP狀態皆回傳回應而不拋(分類見W14);`timeRequest`以`AbortController`涵蓋自送出至收完本體.
- 網址:`new URL(endpoint)`;只支援`http`、`https`(其他協定`ERR_BAD_REQUEST`,無法解析`ERR_INVALID_URL`);`#`以後不送,端點既有之查詢字串保留並以`&`接上參數(`URLSearchParams`組,鍵序同參數物件;英數、`_`、`-`、`.`、非ASCII與1.0.81逐字相同,`: $ , ! ' ( ) ~`改為百分比編碼).
- 標頭:明給只有`Accept: application/json`;端點含帳密者百分比解碼(解不出者原樣)後以`Authorization: Basic`送出,網址不帶帳密(內建fetch不接受);轉址依fetch之預設跟隨(上限20次),跨來源時`Authorization`由fetch移除.
- 回應:`text()`(UTF-8、去BOM)後`JSON.parse`,解析失敗(含空本體)保留原字串、由`classifyResult`依形狀判`invalidResponse`;標頭以`headers.get()`讀,重複之`Retry-After`只看第一項(W13).回傳之回應為`{ status, headers, data, url }`;`url`為最終網址(`downloadData`之`url`訊息用之).
- 失敗:`err`只帶`{ code }`(不含網址或原生錯誤).代碼:本套件逾時中止`ERR_CANCELED`;收本體中途連線中斷`ERR_BAD_RESPONSE`;轉址過多`ERR_FR_TOO_MANY_REDIRECTS`;其餘取原生錯誤(`cause`)之字串code,再把`UND_ERR_SOCKET`對應`ECONNRESET`、`UND_ERR_CONNECT_TIMEOUT`、`UND_ERR_HEADERS_TIMEOUT`、`UND_ERR_BODY_TIMEOUT`對應`ETIMEDOUT`(歸`timeout`);無代碼`null`(無法解析之HTTP回應、fetch拒絕之保留埠).
- 已知與舊用戶端之差異:見README〈Breaking changes〉之「HTTP 改用 Node 內建 fetch」一項(連線10秒、標頭與本體各約300秒之上限;轉址20次;保留埠;`url`訊息不帶帳密).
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
- metrics之訊息(W28)不帶網址(只有交易對與日期),故不經`maskRequestUrl`;metrics不自組查詢參數,`SELF_PARAMS`不變.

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
- 測試:`unit-metrics` R7;`api-metrics` M6~M10、M10c(未取完時不刪)、M14(讀不到);`unit-monthStore` MS1~MS4(W33)、MS14~MS19(W43).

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

### W34 日期之曆法運算與時區轉換之分工(第846項;使用者2026-12-03裁示)

- 曆法運算(月與日之加減、日之列舉、日期與時刻之存在判定)一律用wsemi之函數,不自寫,亦不以只比對字面之正則代替存在判定:月檔之次月用`addMonth`(`monthStore.mjs`之`monthBounds`);metrics之UTC日逐日用`addDay`惰性迭代(`downloadMetrics.mjs`之`fetchMetricsDays`;**不用**`getTimeBetween`——其先展開整段陣列,第846項當時公開入口之`timeStart`可早至0100年,約70萬項、實測約0.4秒與37MB才送出第一個請求;下限改1970後仍照惰性迭代);日期與時刻之存在判定用`isday`、`istime`(`parseMetricsCsv`之`create_time`、`monthStore.mjs`之月檔各列、`checkDataComplete`之末列開始與結束時間、各入口之`dayStart`與`timeStart`、`timeEnd`、`retryAfter.mjs`之HTTP日期).新曆法運算而wsemi已有者(`addYear`、`getMonthLastDay`、`getTimeBetween`等)照用.相依下限wsemi 1.9.97(`addDay`).
- 時、秒之加減亦用wsemi(wsemi 1.9.107起有`addHour`、`addSecond`;舊版本條稱wsemi無此二函數,已過時):`saveData.mjs`之分段起點`addHour(_timeStart, n)`與分段終點`addSecond(te, -1)`皆為時間字串之線性牆鐘加減(兩函數無`timeZone`選項,與主機本地時區無關),取代改前之dayjs`.add(n, 'hour')`、`.add(-1, 'second')`(隨主機時區之日光節約而於切換日偏1小時,P3).有日光節約之目標時區之直接下載,分段之界線為線性之牆鐘字串,請求之起訖為本段起點至下一段起點(W41;`addSecond`所得之`te`只供回傳與訊息).
- 時刻與目標時區之牆鐘字串之互轉用wsemi之`datems2strTZ`、`time2msTZ`,單一實作在`src/timeZone.mjs`(W41).dayjs(由wsemi提供,`package.json`不宣告)只剩兩處,理由見W41〈不改之站點〉.
- 不屬曆法運算、照直接以數值或內建:毫秒之瞬時運算(格點對齊、UTC日之毫秒界`[00:00, 次日00:00)`、`fetchMetricsDays`之`現在 − 24小時`、`fail.startTime`)、ISO與HTTP日期字串之`Date.parse`、`toISOString`(格式化)、`getOffsets`之偏移取樣與偏移字串補零(以`Intl`取偏移;dayjs會把絕對值16以內之偏移當成小時,W7).
- 語意差異與處置(各有測試):
    - 月檔名之年份未滿1000者(本套件不會產生):舊版以未補零之年份組字串,起訖得`NaN`而不檢查該月之範圍(任何月份之列皆合格;099912之迄界原即有限);現起訖依字面之4位年份(0000~0099不對映為1900~1999,與主機時區無關;其月內之列毫秒為負,本即不合格);月外之列使檔不合格.`unit-monthStore` MS6.
    - 9999年12月:`addMonth`超出0000~9999回`''`,`endMs`為`NaN`(與舊版自寫之10000年解析結果相同);無效之月(`monthBounds`直接呼叫,公開入口不可達)亦`NaN`(舊版算成下一年1月).`unit-monthStore` MS7.
    - 分段檔末列、月檔任一列之時間字串為不存在之日期時刻:舊版只比對字面(dayjs解析時進位),現末列`invalidRow`、月檔不合格(收嚴;本套件寫出者恆為存在之時刻).`unit-checkDataComplete` U11c、`unit-monthStore` MS8.
    - `fetchMetricsDays`(內部)之起訖超出UTC年份0000~9999(公開入口不可達:`timeStart`不早於1970(W35),終點以現在為上限):任一端超出即不請求(舊版照算出非法日期字串而請求);非有限之起訖不請求(同舊版).`api-metrics` M1c.
- 公開入口之時間下限見W35(原本條之年份0100限制與`'00'`起首之判定已由W35取代).
- 盤點:`Grep "isday\(" src`只在`opts.mjs`(`isDayStart`)與`downloadMetrics.mjs`之逐日迴圈.
- 盤點:`Grep "Date\.UTC|setUTC|getUTC|getFullYear|getMonth\(|getDate\(" src`只在`opts.mjs`(`isExistTime`之當月天數)與`retryAfter.mjs`(`year850`取現在之年,判兩位數年之世紀)各1處;`Grep "\.add\(-?[0-9a-z]+, '(hour|second)'\)" src`只剩`saveData.mjs`之一行註解(分段之時、秒加減已改`addHour`、`addSecond`;`Grep "addHour\(|addSecond\(" src`只在`saveData.mjs`各1處;其餘`.add(`皆為`Set`);`Grep "padStart\(" src`只在`aggregateData.mjs`(小數位)、`intervals.mjs`(偏移字串)與`retryAfter.mjs`(由HTTP日期各欄組ISO字串之月日、兩位數年補為四位,2處);`Grep "istime\(" src`在`checkDataComplete.mjs`、`downloadMetrics.mjs`、`fundingCommon.mjs`、`monthStore.mjs`、`retryAfter.mjs`;`Grep "d\{2\}T.d\{2\}:" src`為0(不以日期時刻之正則代替`istime`;`downloadMetrics.mjs`之`reCreateTime`以空白分隔、只驗分隔字元,存在判定仍由`istime`);`Grep "from 'wsemi/src/(addMonth|addDay|istime|isday)\.mjs'" src`對照上列站點;`Grep "\"dayjs\"" package.json`為0.
- 測試:`unit-monthStore` MS5~MS8;`api-metrics` M1~M3、M1b、M1c、M8;`unit-metrics` R3;`unit-checkDataComplete` U11、U11c;`unit-funding` U5;分段起點:`api-dstTimeZone` DT1~DT3、`api-hostTimeZone` HT14(目標`Etc/GMT-8`自2024-03-01起每24小時一段共300段,各主機時區之起點等於毫秒累加;改前主機`America/New_York`有238段晚1小時).

### W35 公開入口之時間下限1970-01-01T00:00:00Z(第846項;主控2026-12-03裁示;K線之`dayStart`於2026-12-22由改用預設收嚴為拒絕,見下)

- 範圍:K線、資金費率、metrics之`opt.dayStart`,與`downloadData`、`downloadFunding`、`downloadMetrics`之`timeStart`、`timeEnd`.理由:幣安之`startTime`、`endTime`為1970-01-01T00:00:00Z起之毫秒,更早者本即無效;古年份經時間函式庫靜默換成別的年份,同一資料口徑不得如此.`aggregateFunding`、`aggregateMetrics`之`records`各筆之`timeMs`為資料,不在此限.
- 兩判定皆須通過,單一實作在`src/opts.mjs`,他處不另寫:
    - 文字判定`isTimeText`(先於時間函式庫解析):帶四位數之年份且>=1970.起首為四位數字或±六位(ISO擴充年份)者取之,其他寫法(原生`Date`解析,只有`downloadData`收)取獨立之四位數字,任一>=1970即過;沒有四位數年份者(`'1/2/20'`、`'Jan 2'`)不過.用途:dayjs把`0075`解為1975、原生解析把`'Jan 2 0010'`解為2010,只看換算會放行.
    - 換算判定`isTimeMs`:依該入口之`timeZone`換算之毫秒>=0(`NaN`不過),且**檢查之值即送出之值**(各入口就其`startMs`、`endMs`判定,不另算一次).用途:`'1970-01-01T00:00:00'`配`+08:00`為負.
    - `isDayStart(v, timeZone)` = `isday` + 文字判定 + (給了timeZone者)其00:00之換算判定.`v >= '1970-01-02'`者任何UTC偏移皆不為負,免換算——dayjs之tz解析會讀取現在時刻,多讀會使前進式假時鐘下之檔案修改時間偏移(對拍54處差異);會換算者只有`'1970-01-01'`一值且只看正負,故不改經`timeZone.mjs`(W41).時區無法換算(無效時區)時回true,由時區之檢測報錯(訊息不變).
- 處置沿用各入口既有慣例:資金費率、metrics拒絕(`checkTime`+`checkTimeMs`;`readDayStart`只做文字判定,換算判定在`readTimeZone(rd, dayStart)`,故「dayStart、timeZone、aggregateFrom」之檢測順序不變);K線之`dayStart`:`saveData`、`syncData`、`getIntervalPlan`經`readDayStart(rd)`(`rd.strict`,`src/intervals.mjs`)**給了而無效即拒**`invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z`(決定資料起點,屬資料口徑,規格§11 K3例外;改前改用預設`2020-01-01`,2026-12-22起收嚴),`getOffsets`(內部取樣)仍退回預設`2020-01-01`;`downloadData`拒絕`invalid timeStart`、`invalid timeEnd`(文字判定在原檢查位置,換算判定在讀`timeZone`之後、任何連網之前).
- `downloadDataDetail`(`saveData`之路徑)為同一判定,不另開旗標:分段起訖由已判定之`dayStart`算出,下限之後不落入古年份.實測(第846項):下限附近有偏移變動之主機時區與數個固定者共10個×431個目標時區×`dayStart`二值之分段起訖87,920筆0違反;真的`saveData`(替身`fetch`)5個主機時區各5組,`startTime`皆不為負、不拋錯;`api-saveDataAggregate` G19.
- 盤點:`Grep "isTimeText\|isTimeMs\|isDayStart" src`——定義在`opts.mjs`;使用站:`downloadData.mjs`(2+2)、`fundingCommon.mjs`(`checkTime`、`checkTimeMs`、`readDayStart`、`readTimeZone`)、`intervals.mjs`(`getOffsets`、`getIntervalPlan`)、`saveData.mjs`(2)、`syncData.mjs`.`Grep "checkTimeMs\(" src`:`downloadFunding.mjs`、`downloadMetrics.mjs`各2.`Grep "get\(opt, 'dayStart'\)" src`之各處其後皆緊接`isDayStart(dayStart, timeZone)`.`Grep "startsWith\('00'\)\|from the year" src test README.md`:`src`、`test`為0;README只在Breaking changes敘述舊訊息.
- 測試:`api-requestKlines` K16;`unit-intervals` I10;`api-saveDataAggregate` G18、G19;`unit-funding` U8b;`api-funding` F7、F13b;`unit-metrics` R10、R11.

### W36 資料夾之建立與列舉(`src/folders.mjs`、`src/monthStore.mjs`;2026-12-22)

- 資料夾可為目錄連結(符號連結、junction),一律跟進連結.不另判定資料夾是否存在(判定為否與讀不到狀態分不開,W43):列舉者直接列舉並分辨錯誤碼(`listMonthTags`);建立一律`ensureFolder(fd)`:已是資料夾(含指向資料夾之連結)者不動,不存在才`chkFsResult(fsCreateFolder(fd, { followLink: true }), 'failed to create the data folder')`,建不起來(上層為檔案、懸空連結、無權限)即以固定訊息拒絕(不帶路徑,系統錯誤碼設於`err.code`),**先於任何連網與寫檔**.`opt.fdData`指向一般檔案者同(建夾即失敗).
- 站點:`saveData.mjs`(`saveData`之合併路徑、`saveNative`)、`aggregateData.mjs`(合併之輸出夾)、`monthStore.mjs`(`mergeMonth`);`Grep "fsCreateFolder\(" src`只在`folders.mjs`(1處);`Grep "fsIsFolder" src`為0.同檔之`nameOf(fd, fn)`為訊息內檔案之名稱(末三段資料夾加檔名,不含根資料夾),見W42.
- 測試:`unit-folders` FD2、FD3(真junction、懸空連結、上層為檔案);`unit-monthStore` MS9、MS10、MS13(列舉:實體資料夾、junction、檔案、不存在、懸空連結);`api-saveDataWrite` SW1、SW2.

### W37 寫入之原子性與寫檔失敗(分段檔、合併檔、月檔、紀錄檔;2026-12-22)

- 寫檔一律`chkFsResult(fsWriteTextAtomic(fp, text), '<固定訊息>')`(wsemi:同夾暫存檔`<目標>.<pid>-<時間36進位>-<隨機4>.tmp`以`wx`建立、寫入、`renameSync`;占用類錯誤EBUSY、EPERM、EACCES有界重試3次,等待為**同步阻塞**(50×n毫秒),本套件為排程批次工具,可接受;目標須不存在或一般檔,資料夾占位得字串錯誤、無系統碼);刪除一律`chkFsResult(fsDeleteFileSafe(fp), '<固定訊息>')`(目標不存在視為成功).訊息固定、不帶路徑,系統錯誤碼設於`err.code`;暫存檔不被當成分段或月檔(分段只讀`.csv`、月檔以名稱正則).檔案內容、檔名與改前逐字相同;**寫完後**才`utimesSync`把修改時間設為請求時刻(套在最終檔上).
- 固定訊息:分段檔`failed to write the segment file`、設定修改時間`failed to set the modification time of the segment file`、合併檔`failed to write the aggregated segment file`與`failed to set the modification time of the aggregated segment file`、月檔`failed to write the month file`、刪月檔`failed to remove the month file`、紀錄檔`failed to write the gap record file`與`failed to delete the gap record file`.
- **寫檔失敗不得被當成成功**(P2):`saveData`之分段檔寫入失敗(含設定修改時間失敗)時,印`can not save file <name>/<type>/<資料夾名>/<檔名> (<錯誤類別與代碼>)`(W42),記下**第一個**錯誤,其餘分段照常處理、缺根紀錄照常更新,全部處理完後以該錯誤reject;已寫成之分段保留,重跑補齊.更新紀錄時讀不到分段檔者同此作法(印`can not read file`,與寫檔失敗共用「第一個錯誤」;W43).合併檔寫入失敗以`aggregateData`拋出之錯誤使`saveData`reject.紀錄檔(`_gaps.json`)為快取性質,寫入失敗只印同格式之一行、不使呼叫reject.資金費率與metrics之月檔寫入失敗維持既有`saveError`/`complete: false`/`failed[kind: 'saveError']`模型(不reject).
- 站點:`Grep "fsWriteTextAtomic\(|fsDeleteFileSafe\(" src`:`saveData.mjs`(分段檔1)、`aggregateData.mjs`(合併檔1)、`monthStore.mjs`(月檔寫入1、刪除1)、`gaps.mjs`(紀錄檔寫入1、刪除1);`Grep "writeFileSync|renameSync|unlinkSync|rmSync" src`為0(`utimesSync`另計,見上).
- 測試:`api-saveDataWrite` SW3(占位資料夾)、SW4(EBUSY之`err.code`、原內容保留、無暫存殘留)、SW5(暫存名、改名、`utimes`套在最終檔)、SW8(合併檔寫入失敗與修改時間設不了)、SW9(分段檔修改時間設不了);`api-saveDataGaps` S27、S27b(首個錯誤);`api-saveData` I13;`unit-gaps` U9;`unit-monthStore` MS11、MS12.

### W38 輸入之時間須為存在之日期時刻(`src/opts.mjs`之`isExistTime`;2026-12-22,BN5)

- `downloadData`之`timeStart`、`timeEnd`:時間函式庫會把`'2024-02-30T00:00:00'`靜默進位為03-01,改抓別一天之資料(決定資料口徑),故給了而不存在者拒`invalid timeStart`、`invalid timeEnd`(先於任何連網).年份超出9999者同樣拒絕(帶時區偏移之寫法以換算為UTC後之年份計;`toMs`經`time2ms`,五位數年份不合其格式而得`NaN`).判定`isExistTime`鏡射時間函式庫之解析樣式`^(\d{4})[-/]?(\d{1,2})?[-/]?(\d{0,2})[Tt\s]*(\d{1,2})?:?(\d{1,2})?:?(\d{1,2})?[.:]?(\d+)?$`,**只擋日曆與時鐘之溢位**(月13、日超過該月天數、閏年2月29、時24以上、分秒60以上);不符樣式者(`'2023/11/14'`、`'Nov 14 2023'`等本函式庫既接受之寫法)由其他判定(`isTimeText`、`isTimeMs`)照舊處理,不收嚴.
- `dayStart`(`saveData`、`syncData`、`getIntervalPlan`):`isday`已擋不存在之日期;改前無效者改用預設,現給了而無效即拒(W35).
- 測試:`api-saveDataWrite` SW7;`api-requestKlines` K16;`api-downloadDataOpts` DD6(年份超出9999).

### W39 主入口之名稱(2026-12-22,R1)

- 主入口檔與工廠名為`WDwdataBinance`(`src/WDwdataBinance.mjs`、預設匯出、`WDwdataBinance()`);改前拼為`WDwdataBinace`(少一個n),**不留舊名之相容層**(自有套件原則:不做舊版相容,下游連帶修正).`toolg/gDistRollup.mjs`之`fns`為`'WDwdataBinance.mjs'`;`docs/`、`dist/`為發布時產製,不改.下游只以深層路徑匯入`src/saveData.mjs`與`src/intervals.mjs`,其匯出名稱不變.
- 盤點:`Grep "Binace" src test README.md g-*.mjs toolg sgud package.json`:除本條與README〈Breaking changes〉敘述舊拼寫之句外為0(`src/`、`test/`、`g-*.mjs`、`toolg/`、`package.json`皆0).
- 測試:`api-entrances` N10(以新名匯入主入口、舊檔不存在、函數鍵集合、`gDistRollup.mjs`之`fns`).

### W40 選項之判讀(三句判定表;2026-12-22,BN2、BN3、BN4)

- 讀取一律經wsemi`getOptReader`之`rd`(只讀自有屬性、每鍵一次,`undefined`與`null`為未給).逐鍵先問三句:①決定刪除、回收或保留量?②決定接管他人資源?③決定寫入目標或資料口徑?任一為是即規格§11之K3例外:`rd.strict`/`rd.strictInt`,給了而無效即拒`invalid opt.<名稱>: must be <種類>`(先於任何連網、建夾、寫檔,不帶輸入值);其餘無效取預設(`rd`/`rd.int`).
- 判定表(③資料口徑或寫入目標;「改前」為2026-12-22前之結果):

| 鍵(函數) | 用途 | ① | ② | ③ | 處置 | 改前 |
|---|---|---|---|---|---|---|
| `dayStart`(K線三函數) | 資料起點 | 否 | 否 | 是 | 拒 | 無效改預設`2020-01-01` |
| `timeZone`(K線、`downloadData`、`checkDataComplete`) | 時間標示與請求起訖 | 否 | 否 | 是 | 拒 | `saveData`已拒;`downloadData`、`checkDataComplete`非字串改預設 |
| `aggregateFrom`(K線) | 取得方式與資料夾 | 否 | 否 | 是 | 拒 | 已拒 |
| `interval`(`syncData`之opt) | 週期 | 否 | 否 | 是 | 拒 | 非字串改`'1m'` |
| `fdData`(K線、資金費率、metrics) | 寫入目標 | 否 | 否 | 是 | 拒(含全空白) | 全空白通過 |
| `name`、`type`、`symbol`、`endpoint`(必要引數) | 路徑與請求 | 否 | 否 | 是 | 拒 | 已拒 |
| `timeStart`、`timeEnd`(`downloadData`) | 資料範圍 | 否 | 否 | 是 | 拒(不存在之日期) | 進位為別一天 |
| `noDataTimes`、`timeNoData` | 何時永久標註缺根(之後不再抓) | 是(保留量) | 否 | 是 | 拒 | 已拒 |
| `dataNum`、`dataSec`(`checkDataComplete`) | 完整性之判定基準 | 否 | 否 | 是 | 拒 | 已拒(訊息改) |
| `useDryRun`(`saveData`) | 是否寫檔 | 否 | 否 | 是 | 拒(非布林) | 非布林視為false,真的下載並寫檔 |
| `proxy` | 已移除 | 否 | 否 | 否 | 拒 | 已拒 |
| `timeGrace`(`saveData`、`syncData`、`checkDataComplete`) | 收棒後寬限 | 否 | 否 | 否 | 預設(`Infinity`不得使分段永遠重抓) | `isp0int`收`Infinity`、`'0x10'`(16)、超上限 |
| `timeBudget`(`saveData`) | 每次處理舊分段之時間上限 | 否 | 否 | 否 | 預設 | 同上 |
| `retryTimes`、`timeRetry`、`timeRetryMax`、`timeRequest`、`netFailTimes` | 重試與逾時 | 否 | 否 | 否 | 預設 | 同(`readIntOpt`) |
| `timeSyncInterval`(三個sync) | 同步間隔 | 否 | 否 | 否 | 預設 | 同 |
| `useShowLog`、`debug`、`funLog` | log | 否 | 否 | 否 | 預設 | 同 |
| `useResetGaps`(`saveData`) | 本次先刪期間內缺根紀錄 | 是(刪除紀錄) | 否 | 否 | 只有`true`啟用,其餘視為未給(無效即**不刪**,安全側) | 同(例外申請,見報告) |
| `mtimeMs`(`checkDataComplete`) | 檔案修改時間 | 否 | 否 | 否 | 無效即`'noMtime'`(判不完整而重抓,安全側) | 同 |
| `limit`、`timeRequestGap`(資金費率、metrics) | 每頁筆數、請求間隔 | 否 | 否 | 否 | 預設 | 同 |

- 測試(資料驅動,逐鍵×〔未給、`null`、合法、數字字串、`0`、負數、小數、`Infinity`、`NaN`、`'0x10'`、非數字、超出上限〕):`unit-optionMatrix` OM1(一般整數鍵9組)、OM2(嚴格整數鍵4組,訊息逐字且不帶值)、OM3(`useResetGaps`)、OM4~OM6(`checkDataComplete`之`mtimeMs`、`timeGrace`、`timeZone`)、OM7(嚴格鍵×`saveData`與`syncData`:先於連網與建夾)、OM8(`saveData`之`timeGrace`經乾跑之待抓清單)、OM9(`timeBudget`經本機假交易所之請求數)、OM10(`syncData`建立不啟動計時器);`unit-optionNotice` ON1~ON7(`opt.debug === true`時一般鍵無效值之提示文字逐字,含`dataNum`、`dataSec`下限1之邊界;每鍵取「僅規格範圍判定下才被拒」之值,因同一tag與鍵每行程只警告一次);`api-saveDataGuards` G1~G6(嚴格鍵之訊息逐字,涵蓋`saveData`、`syncData`、`getIntervalPlan`、`checkDataComplete`)、`api-downloadDataOpts` DD1~DD5(`downloadData`之`timeZone`嚴格與時區名判定、`useConvertToCsv`與`useShowLog`之警告與生效、回應列之開盤與收盤時間戳判定)、`api-saveDataHang` HG1(子行程乾跑,使分段迴圈之同步懸置以逾時現形)、`unit-intervalsHost` IH1~IH2(主機預設語系不影響偏移判讀;非整分偏移之時區拒絕)、`unit-isExistTime` IE1~IE4(`isExistTime`對dayjs解析之對拍與界線)、`unit-aggregateFolder` AF1~AF5(合併資料夾建立、檔案占用、連結、輸出內容與`utimesSync`引數)、`api-syncDataOrder` SO1~SO2(`syncData`建立時時區先於週期鍵之判定次序;dayStart須傳入週期計畫);既有之逐鍵案:`api-requestKlines` K11、`unit-gaps` U6、`unit-checkPaths` P6、`unit-funding` U8b.
- 新增選項時:先填本表(三句),再選`rd`或`rd.strict`系列,並於`unit-optionMatrix`加一列;`Grep "isp0int\|readIntOpt\|cint(" src`為0.

### W41 時刻與目標時區之牆鐘字串之互轉(`src/timeZone.mjs`)

- 毫秒轉牆鐘字串、牆鐘字串轉毫秒,一律經`src/timeZone.mjs`之`ms2time(ms, timeZone)`(`YYYY-MM-DDTHH:mm:ss`)、`ms2tag(ms, timeZone)`(14位數字)、`time2ms(t, timeZone)`,內部為wsemi之`datems2strTZ`、`time2msTZ`(偏移取自`Intl`);**不用dayjs之時區外掛**:它以主機本地時間中轉,主機有日光節約者於其切換時段差1小時(格式化:落在主機春季跳過之一小時者;解析:主機標準偏移為0而有日光節約者之切換時段),同一輸入之結果因主機而異.例:主機`America/New_York`、目標`Asia/Taipei`之`1m`,2023-03-12之02:00至14:00各段之檔名晚1小時,14:00與15:00兩段寫到同一檔;2023-11-05之02:00至13:00各段早1小時,01:00與02:00兩段寫到同一檔.
- 無效值:`ms2time`、`ms2tag`回空字串;`time2ms`回`NaN`(`time2msTZ`之`null`須轉換:`null >= 0`為真,會使無效之起訖通過界線判定).
- 目標時區有日光節約者(`time2msTZ`之預設`disambiguation`,不另給;例外見次條,`Grep "'later'" src`只有`checkDataComplete.mjs`、`gaps.mjs`、`timeZone.mjs`):不存在之時刻往後推移該時段之長度;出現兩次之時刻**恆取較早者**,不讀現在,同一字串之結果不隨執行季節而異(改前以該時區於執行當下之偏移選較早或較晚者).由此:月檔該月起點落在重複時段者(`America/Havana`之2020-11-01 00:00),起點之筆屬該月,讀回時合格(改前於冬季執行時整檔不合格).
- 直接下載之分段恆為`[本段起點, 下一段起點 − 1秒]`(毫秒,由`saveNative`之`range`給定,經`downloadDataDetail`之第8參數送出;不以`te`之字串換算):秋季重複之時段兩次出現皆在內,春季整段落在跳過之時段者(起點推移後不早於下一段起點)不請求;各段首尾相接,不缺、不重複.長度不等於名目時數者,應有筆數以`gridOpens`計.讀回時(`checkDataComplete`之末列、`readCsvOpens`中不晚於前一列者)以`time2ms`之第3參數`'later'`取較晚者,為其僅有之兩處用途.第二次出現之根不記入紀錄檔(`from`為牆鐘字串,讀回即成第一次出現),缺漏時該段每次重抓.守門:`api-dstTimeZone` DT4~DT7.
- 站點:`Grep "ms2time\(|ms2tag\(|time2ms\(" src`——`aggregateData.mjs`、`aggregateFunding.mjs`、`aggregateMetrics.mjs`、`checkDataComplete.mjs`、`downloadData.mjs`、`downloadFunding.mjs`、`downloadMetrics.mjs`、`gaps.mjs`、`monthStore.mjs`、`saveData.mjs`、`saveFunding.mjs`、`saveMetrics.mjs`、`syncData.mjs`、`syncFunding.mjs`、`syncMetrics.mjs`共15檔;`Grep "datems2strTZ|time2msTZ" src`只在`timeZone.mjs`.
- 不改之站點(`Grep "from 'dayjs" src`只剩此兩檔):
    - `opts.mjs`之`isDayStart`:只在`'1970-01-01'`時換算,且只用結果之正負.全部IANA時區為主機×全部IANA時區與固定偏移為目標×現在為冬與夏,共356,972組,與`time2ms`之判定0差異,無缺陷可改.
    - `downloadData.mjs`之`ot.utc(v)`:只以utc外掛把`timeStart`、`timeEnd`之寬鬆寫法(`'2023/11/14'`等)拆成牆鐘各欄,時區換算仍由`time2ms`;由原生`Date`解析而未帶時區之寫法(`'Nov 14 2023'`)仍依主機時區(README已載).
- 改動本模組時之對拍(與1.0.107之dayjs寫法比;主機取無日光節約者如`Asia/Taipei`,現在分別設於冬季與夏季):格式化逐值相同;解析之差異只有兩類,其餘須逐值相同.①目標時區重複時段內之時刻(改為恆取較早者);②目標時區有日光節約或改過基準偏移者,切換處附近少數牆鐘字串原解為差1小時,現為正確——2017~2027年各切換處前後30小時所見者:`America/Godthab`(同`America/Nuuk`)2017~2023年春季切換日23時(現在為夏季)、`America/Ojinaga` 2017~2022年春季切換日03時(現在為夏季)、`America/Scoresbysund` 2017~2023年秋季切換前一日23時(現在為2024-03-31以後之冬季).有差異者逐筆換算回牆鐘,以獨立之時區實作(如`Temporal`)判哪一邊正確,不以「與舊值相同」為準.
- 測試:`unit-timeZone` TZ1~TZ7;`api-hostTimeZone` HT1~HT14(7個主機時區各一子行程,先斷言偏移已生效,逐站點與UTC主機之期望值相同;HT9b釘住`1m`各段一段一檔,含改前寫到同一檔之兩組分段)、HT15(現在固定於冬季與夏季各一子行程,先斷言目標時區之偏移不同,重複時段之結果相同:起訖與檔名取較早者,末列之收棒取較晚者);`unit-monthStore` MS5~MS7;`unit-checkDataComplete` U7b;`api-dstTimeZone` DT1~DT7(DT4、DT5為切換處之各段首尾相接且各根不缺不重複,DT6為第二次出現期間之即時同步,DT7為該時段內之缺根).新增站點者於`test/tools/hostTzChild.mjs`加一項(主機時區者加於`sites`,季節者加於`seasonSites`).

### W42 錯誤之印出

- 印出捕捉到之錯誤一律為固定前綴加wsemi`getDiagBriefErr(err, { format: 'text', nested: ['cause'] })`(`(<錯誤類別> <代碼>)`,無代碼者只有類別),不印錯誤物件、`err.message`、堆疊、本機路徑(系統錯誤之訊息含絕對路徑,Node印出錯誤物件時另列`path`).分段檔、缺根紀錄檔、月檔以`<name>/<type>/<資料夾名>/<檔名>`表示(`folders.mjs`之`nameOf(fd, fn)`單一實作:取資料夾路徑之末三段),不含根資料夾.
- 站點:`Grep "getDiagBriefErr\(" src`——`syncData.mjs`、`syncFunding.mjs`、`syncMetrics.mjs`(`can not sync ... for symbol[...]`)、`downloadData.mjs`(`can not get k-data for symbol[...]`)各1,`saveData.mjs`2(缺根紀錄檔之`can not save file`;分段檔之`can not save file`與`can not read file`共用`keepErr`)、`monthStore.mjs`2(`can not save file`、`can not remove file`).
- 盤點:`Grep "err\.message|err\.stack|, err\)" src`為0;`Grep "console\.log\(.*\berr\b" src`之各列(上列8處)皆含`getDiagBriefErr(`.請求失敗之`status[...] code[...]`訊息(W13、W17、W28)只印分類、狀態碼與代碼,不經捕捉之錯誤物件,不屬本條.
- 刻意不套:`opt.useShowLog`為`true`時之`not complete`訊息印分段檔之完整路徑(使用端要求之log,非錯誤).
- 測試(整行逐字):`api-syncErrorLog` SE1、SE2(訊息內植入之路徑與記號不得出現);`api-downloadDataOpts` DD5;`api-saveDataWrite` SW3、SW4(分段檔;SW4含代碼);`api-saveDataGaps` S24、S26(紀錄檔)、S27、S27b(`can not read file`);`unit-monthStore` MS4、MS11、MS12、MS16、MS17(含代碼);`api-funding` F12;`api-metrics` M9.

### W43 讀不到與不存在分開(`src/fileState.mjs`;2026-12-25)

- 決定刪除、覆寫、改抓、沿用前次或登錄缺根者,取檔案之狀態、大小、內容一律經`fileState.mjs`之單一實作:`isDataFile(fp, msg)`(wsemi`fsGetEntryKind`;只有一般檔案為`true`,不存在、資料夾、連結與其他種類為`false`)、`statDataFile(fp, msg)`、`readDataFile(fp, msg)`(後兩者於檔案不存在為`null`).**`false`與`null`只表示不存在(或非一般檔案)**;讀不到(`EPERM`、`EACCES`、`EBUSY`、`EMFILE`等;`ENOENT`,與取種類時之`ENOTDIR`以外)一律拋固定訊息(不帶路徑,系統錯誤碼設於`err.code`),既有資料一個位元組都不動.不用wsemi`fsIsFile`、`fsIsFolder`(讀不到亦回`false`).
- 固定訊息:狀態與大小`failed to read the state of a data file`、內容`failed to read a data file`、列舉月檔之資料夾`failed to read the data folder`、紀錄檔`failed to read the gap record file`;紀錄須清空而讀不到狀態者用既有之`failed to delete the gap record file`(W15).
- 判定之後、讀取之前被他行程刪除(`ENOENT`)視為不存在:分段檔為`notExist`而下載、合併檔重算、月檔與紀錄檔為無.
- 不加重試(排程套件,下一輪即補做);恢復可讀後之下一次執行自行補齊,不留須人工處理之狀態.
- 站點全集(改前以`fsIsFile`11處、`fsIsFolder`1處判定,與直接`statSync`、`readFileSync`、`readdirSync`者;全部已改,刻意不改者0處):

| 站點 | 改前於讀不到狀態時之後果 | 現況 | 測試 |
|---|---|---|---|
| `monthStore.mjs` `parseMonthFile`(狀態、大小、內容)←`scanMonths` | 自較舊之末筆或`dayStart`重抓 | 呼叫失敗,先於連網 | `unit-monthStore` MS14、MS15;`api-funding` F17;`api-metrics` M14 |
| 同上←`mergeMonth` | 以只含新筆之內容覆寫月檔 | 同寫檔失敗(`saveError`),停止其後各月 | MS16 |
| 同上←`saveMonthRows`刪除前重讀 | 刪除合格之月檔 | 不刪,印`can not remove file` | MS17 |
| 同上←`readMonthRows` | 拋`invalid <label> file` | 拋固定訊息 | MS18、F17、M14 |
| `monthStore.mjs` `listMonthTags`(列舉;改前先以`isFolder`判定,已移除) | 當成空,從頭重抓 | 拋固定訊息 | MS13、MS19 |
| `gaps.mjs` `openGapStore`、`parseGapFile`(狀態、大小、內容) | 累計自第1次重來,或刪除紀錄檔 | `saveData`、`aggregateData`失敗(前者先於連網),`readGaps`拋錯 | `unit-gaps` U14~U16、C7;`api-saveDataGaps` S25 |
| `gaps.mjs` `save`(須清空) | 當成已刪除,清掉待寫之標記 | 拋`failed to delete the gap record file`,由`saveGaps`印出;標記保留 | U17、S26 |
| `gaps.mjs` `readCsvOpens`(狀態、內容)←`saveData.mjs` `updateGaps` | 該段既有各根登錄為缺根 | 該段不更新紀錄,其餘照常,最後以首個錯誤reject | U18、S27、S27b |
| `saveData.mjs` `notExist`之判定、`ckGaps`、`ckComplete`(內容、修改時間) | 整段重抓覆寫 | 呼叫失敗,該段不請求、不覆寫 | S28~S30 |
| `aggregateData.mjs` `statBase`(狀態、修改時間) | 基底較新而未重算 | 拋固定訊息 | `unit-aggregateFolder` AF7 |
| `aggregateData.mjs` `loadBase`(狀態、修改時間、內容) | 以缺該段之各根重寫合併檔 | 拋固定訊息,不寫該合併檔 | AF8、S31 |
| `aggregateData.mjs` `readAgg`、是否重算之判定、沿用者之修改時間 | 重算;基底已不全者以較少之根重寫 | 拋固定訊息,不寫該合併檔 | AF6、AF9 |

- 分段由新到舊邊判定邊下載(W4):讀不到某舊分段時,較新之分段(至少含最新分段)已請求並寫成而保留,該段與更舊者本次不請求;本次之缺根紀錄不寫入(下一次執行重新觀察).
- 合併檔逐段寫成:讀不到時,此前已寫成之較早合併檔不回復(下一次依W5之規則重算).
- 盤點:`Grep "fsIsFile\(|fsIsFolder|existsSync\(" src`為0;`Grep "statSync\(|readFileSync\(|readdirSync\(|fsGetEntryKind\(|fsReadText\(" src`只有`fileState.mjs`(`fsGetEntryKind(`、`statSync(`、`fsReadText(`各1)與`monthStore.mjs`(`readdirSync(`1);`Grep -c "isDataFile\(|statDataFile\(|readDataFile\(" src`(列數):`monthStore.mjs`3、`gaps.mjs`7、`saveData.mjs`4、`aggregateData.mjs`8(`loadBase`之狀態與修改時間同列);`Grep "catch \(err\)" src`中不得有包住讀檔而回`null`、`false`或空值者(`gaps.mjs`之兩處只包`JSON.parse`與範圍檢查,屬內容不合格).
- 測試之作法:`test/tools/fsFault.mjs`之`withFault`令指定路徑、指定函數、指定第幾次之呼叫擲出`EPERM`、`EBUSY`,斷言命中次數、固定訊息與錯誤碼、檔案逐位元組不變、還原後再跑一次之結果;函數本身見`unit-fileState` FS1~FS4.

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
| 刪除檔案之站點 | `Grep "unlinkSync\|fsDeleteFileSafe\(" src` | `unlinkSync`為0;`fsDeleteFileSafe(`在`gaps.mjs`(紀錄檔1;W37)、`monthStore.mjs`(W19與W29之不合格且無筆之月檔1;W33) |
| 寫檔之站點 | `Grep "fsWriteTextAtomic\(" src` 與 `Grep "writeFileSync\|renameSync\|rmSync" src` | 前者:`saveData.mjs`(分段檔)、`aggregateData.mjs`(合併檔)、`monthStore.mjs`(月檔)、`gaps.mjs`(紀錄檔)各1;後者為0(W37);`utimesSync`只在`saveData.mjs`與`aggregateData.mjs`,於寫完之後套在最終檔 |
| 資料夾之建立 | `Grep "fsCreateFolder\(" src` | 只在`folders.mjs`(1;W36) |
| 檔案之狀態與內容之讀取 | `Grep "fsIsFile\(\|fsIsFolder\|existsSync\(" src` 與 `Grep "statSync\(\|readFileSync\(\|readdirSync\(" src` | 前者為0;後者只有`fileState.mjs`之`statSync(`與`monthStore.mjs`之`readdirSync(`各1(W43) |
| 時、秒之加減 | `Grep "addHour\(\|addSecond\(" src` 與 `Grep "\.add\(-?[0-9a-z]+, '(hour\|second)'\)" src` | 前者只在`saveData.mjs`(各1);後者只剩`saveData.mjs`之一行註解(W34) |
| 時刻與牆鐘字串之互轉 | `Grep "from 'dayjs" src`、`Grep "ot\.tz\(" src`、`Grep "datems2strTZ\|time2msTZ" src` | 第一項只有`opts.mjs`、`downloadData.mjs`;第二項只在`opts.mjs`(`isDayStart`);第三項只在`timeZone.mjs`(W41) |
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
