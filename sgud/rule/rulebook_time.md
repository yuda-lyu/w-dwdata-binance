# 規則帳本:日期與時區

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

### W34 日期之曆法運算與時區轉換之分工(第846項;使用者2026-12-03裁示)

- 曆法運算(月與日之加減、日之列舉、日期與時刻之存在判定)一律用wsemi之函數,不自寫,亦不以只比對字面之正則代替存在判定:月檔之次月用`addMonth`(`monthStore.mjs`之`monthBounds`);metrics之UTC日逐日用`addDay`惰性迭代(`downloadMetrics.mjs`之`fetchMetricsDays`;**不用**`getTimeBetween`——其先展開整段陣列,第846項當時公開入口之`timeStart`可早至0100年,約70萬項、實測約0.4秒與37MB才送出第一個請求;下限改1970後仍照惰性迭代);日期與時刻之存在判定用`isday`、`istime`(`parseMetricsCsv`之`create_time`、`monthStore.mjs`之月檔各列、`checkDataComplete`之末列開始與結束時間、各入口之`dayStart`與`timeStart`、`timeEnd`、`timeZone.mjs`之時間輸入(W38)、`retryAfter.mjs`之HTTP日期).新曆法運算而wsemi已有者(`addYear`、`getMonthLastDay`、`getTimeBetween`等)照用.相依下限wsemi 1.9.97(`addDay`).
- 時、秒之加減亦用wsemi(wsemi 1.9.107起有`addHour`、`addSecond`;舊版本條稱wsemi無此二函數,已過時):`saveData.mjs`之分段起點`addHour(_timeStart, n)`與分段終點`addSecond(te, -1)`皆為時間字串之線性牆鐘加減(兩函數無`timeZone`選項,與主機本地時區無關),取代改前之dayjs`.add(n, 'hour')`、`.add(-1, 'second')`(隨主機時區之日光節約而於切換日偏1小時,P3).有日光節約之目標時區之直接下載,分段之界線為線性之牆鐘字串,請求之起訖為本段起點至下一段起點(W41;`addSecond`所得之`te`只供回傳與訊息).
- 時刻與目標時區之牆鐘字串之互轉用wsemi之`datems2strTZ`、`time2msTZ`,單一實作在`src/timeZone.mjs`(W41).dayjs(由wsemi提供,`package.json`不宣告)只剩`opts.mjs`一處,理由見W41〈不改之站點〉.
- 不屬曆法運算、照直接以數值或內建:毫秒之瞬時運算(格點對齊、UTC日之毫秒界`[00:00, 次日00:00)`、`fetchMetricsDays`之`現在 − 24小時`、`fail.startTime`)、ISO與HTTP日期字串之`Date.parse`、`toISOString`(格式化)、`getOffsets`之偏移取樣與偏移字串補零(以`Intl`取偏移;dayjs會把絕對值16以內之偏移當成小時,W7).
- 語意差異與處置(各有測試):
    - 月檔名之年份未滿1000者(本套件不會產生):舊版以未補零之年份組字串,起訖得`NaN`而不檢查該月之範圍(任何月份之列皆合格;099912之迄界原即有限);現起訖依字面之4位年份(0000~0099不對映為1900~1999,與主機時區無關;其月內之列毫秒為負,本即不合格);月外之列使檔不合格.`unit-monthStore` MS6.
    - 9999年12月:`addMonth`超出0000~9999回`''`,`endMs`為`NaN`(與舊版自寫之10000年解析結果相同);無效之月(`monthBounds`直接呼叫,公開入口不可達)亦`NaN`(舊版算成下一年1月).`unit-monthStore` MS7.
    - 分段檔末列、月檔任一列之時間字串為不存在之日期時刻:舊版只比對字面(dayjs解析時進位),現末列`invalidRow`、月檔不合格(收嚴;本套件寫出者恆為存在之時刻).`unit-checkDataComplete` U11c、`unit-monthStore` MS8.
    - `fetchMetricsDays`(內部)之起訖超出UTC年份0000~9999(公開入口不可達:`timeStart`不早於1970(W35),終點以現在為上限):任一端超出即不請求(舊版照算出非法日期字串而請求);非有限之起訖不請求(同舊版).`api-metrics` M1c.
- 公開入口之時間下限見W35(原本條之年份0100限制與`'00'`起首之判定已由W35取代).
- 盤點:`Grep "isday\(" src`只在`opts.mjs`(`isDayStart`)、`downloadMetrics.mjs`之逐日迴圈與`timeZone.mjs`(`parseTimeInput`).
- 盤點:`Grep "Date\.UTC|setUTC|getUTC|getFullYear|getMonth\(|getDate\(" src`只在`retryAfter.mjs`(`year850`取現在之年,判兩位數年之世紀)1處;`Grep "\.add\(-?[0-9a-z]+, '(hour|second)'\)" src`只剩`saveData.mjs`之一行註解(分段之時、秒加減已改`addHour`、`addSecond`;`Grep "addHour\(|addSecond\(" src`只在`saveData.mjs`各1處;其餘`.add(`皆為`Set`);`Grep "padStart\(" src`只在`intervals.mjs`(偏移字串)與`retryAfter.mjs`(由HTTP日期各欄組ISO字串之月日、兩位數年補為四位,2處);`Grep "istime\(" src`在`checkDataComplete.mjs`、`downloadMetrics.mjs`、`fundingCommon.mjs`、`monthStore.mjs`、`retryAfter.mjs`、`timeZone.mjs`;`Grep "d\{2\}T.d\{2\}:" src`為0(不以日期時刻之正則代替`istime`;`downloadMetrics.mjs`之`reCreateTime`以空白分隔、只驗分隔字元,存在判定仍由`istime`);`Grep "from 'wsemi/src/(addMonth|addDay|istime|isday)\.mjs'" src`對照上列站點;`Grep "\"dayjs\"" package.json`為0.
- 測試:`unit-monthStore` MS5~MS8;`api-metrics` M1~M3、M1b、M1c、M8;`unit-metrics` R3;`unit-checkDataComplete` U11、U11c;`unit-funding` U5;分段起點:`api-dstTimeZone` DT1~DT3、`api-hostTimeZone` HT14(目標`Etc/GMT-8`自2024-03-01起每24小時一段共300段,各主機時區之起點等於毫秒累加;改前主機`America/New_York`有238段晚1小時).

### W35 公開入口之時間下限1970-01-01T00:00:00Z(第846項;主控2026-12-03裁示;K線之`dayStart`於2026-12-22由改用預設收嚴為拒絕,見下)

- 範圍:K線、資金費率、metrics之`opt.dayStart`,與`downloadData`、`downloadFunding`、`downloadMetrics`之`timeStart`、`timeEnd`.理由:幣安之`startTime`、`endTime`為1970-01-01T00:00:00Z起之毫秒,更早者本即無效;古年份經時間函式庫靜默換成別的年份,同一資料口徑不得如此.`aggregateFunding`、`aggregateMetrics`之`records`各筆之`timeMs`為資料,不在此限.
- 兩判定皆須通過,單一實作在`src/opts.mjs`,他處不另寫:
    - 文字判定`isTimeText`(先於時間函式庫解析):起首四位數字之年份>=1970.各呼叫端皆已先以`isday`、`istime`或`isTimeInput`(W38)判定寫法,起首必為四位數之年份,不另以正則取年.用途:古年份之文字經時間函式庫可能換成別的年份,且帶時差者換算後可能恰過下限.
    - 換算判定`isTimeMs`:依該入口之`timeZone`換算之毫秒>=0(`NaN`不過),且**檢查之值即送出之值**(各入口就其`startMs`、`endMs`判定,不另算一次).用途:`'1970-01-01T00:00:00'`配`+08:00`為負.
    - `isDayStart(v, timeZone)` = `isday` + 文字判定 + (給了timeZone者)其00:00之換算判定.`v >= '1970-01-02'`者任何UTC偏移皆不為負,免換算——dayjs之tz解析會讀取現在時刻,多讀會使前進式假時鐘下之檔案修改時間偏移(對拍54處差異);會換算者只有`'1970-01-01'`一值且只看正負,故不改經`timeZone.mjs`(W41).時區無法換算(無效時區)時回true,由時區之檢測報錯(訊息不變).
- 處置沿用各入口既有慣例:資金費率、metrics拒絕(`checkTime`+`checkTimeMs`;`readDayStart`只做文字判定,換算判定在`readTimeZone(rd, dayStart)`,故「dayStart、timeZone、aggregateFrom」之檢測順序不變);K線之`dayStart`:`saveData`、`syncData`、`getIntervalPlan`經`readDayStart(rd)`(`rd.strict`,`src/intervals.mjs`)**給了而無效即拒**`invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z`(決定資料起點,屬資料口徑,規格§11 K3例外;改前改用預設`2020-01-01`,2026-12-22起收嚴),`getOffsets`(內部取樣)仍退回預設`2020-01-01`;`downloadData`拒絕`invalid timeStart: must be ...`、`invalid timeEnd: must be ...`(訊息見W38;文字判定在原檢查位置,換算判定在讀`timeZone`之後、任何連網之前).
- `downloadDataDetail`(`saveData`之路徑)為同一判定,不另開旗標:分段起訖由已判定之`dayStart`算出,下限之後不落入古年份.實測(第846項):下限附近有偏移變動之主機時區與數個固定者共10個×431個目標時區×`dayStart`二值之分段起訖87,920筆0違反;真的`saveData`(替身`fetch`)5個主機時區各5組,`startTime`皆不為負、不拋錯;`api-saveDataAggregate` G19.
- 盤點:`Grep "isTimeText\|isTimeMs\|isDayStart" src`——定義在`opts.mjs`;使用站:`downloadData.mjs`(2+2)、`fundingCommon.mjs`(`checkTime`、`checkTimeMs`、`readDayStart`、`readTimeZone`)、`intervals.mjs`(`getOffsets`、`getIntervalPlan`)、`saveData.mjs`(2)、`syncData.mjs`.`Grep "checkTimeMs\(" src`:`downloadFunding.mjs`、`downloadMetrics.mjs`各2.`Grep "get\(opt, 'dayStart'\)" src`之各處其後皆緊接`isDayStart(dayStart, timeZone)`.`Grep "startsWith\('00'\)\|from the year" src test README.md`:`src`、`test`為0;README只在Breaking changes敘述舊訊息.
- 測試:`api-requestKlines` K16;`unit-intervals` I10;`api-saveDataAggregate` G18、G19;`unit-funding` U8b;`api-funding` F7、F13b;`unit-metrics` R10、R11.

### W38 輸入之時間之寫法、時差與存在(`src/timeZone.mjs`之`isTimeInput`、`timeInput2ms`;2026-12-29改寫,原為`opts.mjs`之`isExistTime`)

- `downloadData`之`timeStart`、`timeEnd`只收ISO形式:`YYYY-MM-DD`(該日00:00)、`YYYY-MM-DDTHH:mm`、`YYYY-MM-DDTHH:mm:ss`、`YYYY-MM-DDTHH:mm:ss.SSS`(`T`可為一個空白),時刻之尾端可帶`Z`或`±hh:mm`.**帶時差者依其時差**換算(wsemi`timeTZ2ms`),與`opt.timeZone`無關;不帶者依`opt.timeZone`(`time2ms`,W41).
- 本套件只補齊秒數與把空白換成`T`;日期、時刻、時差之存在一律由wsemi之`isday`、`istime`、`istimems`、`istimeTZ`、`istimemsTZ`判定,不自寫、不經dayjs或原生`Date`(前者把`'2024-02-30'`進位為03-01,後者依主機時區).`'24:00'`依wsemi為無效(次日0時寫次日之`00:00`).
- 無效(其他寫法、不存在、早於1970-01-01T00:00:00Z(W35)、換算後晚於9999-12-31T23:59:59.999Z(帶不帶時差同一處判定:`timeInput2ms`之出口,回`NaN`))一律拒同一則固定訊息`invalid timeStart: must be a date or time string YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss[.SSS]] (a time may end with Z or an offset such as +08:00) from 1970-01-01T00:00:00Z to 9999-12-31T23:59:59.999Z`(`timeEnd`同),先於任何連網,不帶輸入值.
- 不套:資金費率與metrics之`timeStart`、`timeEnd`只收`YYYY-MM-DDTHH:mm:ss`(`checkTime`,W22),不收時差.
- `dayStart`(`saveData`、`syncData`、`getIntervalPlan`):`isday`已擋不存在之日期;改前無效者改用預設,現給了而無效即拒(W35).
- 測試:`unit-timeText` TX1~TX5;`api-downloadDataTime` DT-A~DT-F(實際送出之起訖;DT-F為上限,兩引數各驗);`api-saveDataWrite` SW7;`api-requestKlines` K16;`api-downloadDataOpts` DD6(年份超出9999).

### W41 時刻與目標時區之牆鐘字串之互轉(`src/timeZone.mjs`)

- 毫秒轉牆鐘字串、牆鐘字串轉毫秒,一律經`src/timeZone.mjs`之`ms2time(ms, timeZone)`(`YYYY-MM-DDTHH:mm:ss`)、`ms2tag(ms, timeZone)`(14位數字)、`time2ms(t, timeZone)`,內部為wsemi之`datems2strTZ`、`time2msTZ`(偏移取自`Intl`);**不用dayjs之時區外掛**:它以主機本地時間中轉,主機有日光節約者於其切換時段差1小時(格式化:落在主機春季跳過之一小時者;解析:主機標準偏移為0而有日光節約者之切換時段),同一輸入之結果因主機而異.例:主機`America/New_York`、目標`Asia/Taipei`之`1m`,2023-03-12之02:00至14:00各段之檔名晚1小時,14:00與15:00兩段寫到同一檔;2023-11-05之02:00至13:00各段早1小時,01:00與02:00兩段寫到同一檔.
- **先後一律以毫秒比較,不以牆鐘字串比較**:秋季重複之時段內字串不遞增.字串只作輸出、檔名與鍵.盤點:`Grep "[^=<>-](<|>|<=|>=)[^=<>]|\.sort\(|Math\.(min|max)\(" src`逐列看運算元;以字串比較而仍正確者只有三處:`opts.mjs`之`v >= '1970-01-02'`(同格式之日期)、`downloadMetrics.mjs`之`day <= dayEnd`(UTC日)、`gaps.mjs`與`monthStore.mjs`之tag排序(前者只定檔內次序,後者為月首,恆遞增).測試:`api-downloadDataRows` RW5(未收棒之根之結束時間)、RW6、RW7(`saveData`之分段列舉;起點等於現在者列入).
- 無效值:`ms2time`、`ms2tag`回空字串;`time2ms`回`NaN`(`time2msTZ`之`null`須轉換:`null >= 0`為真,會使無效之起訖通過界線判定).
- 目標時區有日光節約者(`time2msTZ`之預設`disambiguation`,不另給;例外見次條,`Grep "'later'" src`只有`checkDataComplete.mjs`、`gaps.mjs`、`timeZone.mjs`):不存在之時刻往後推移該時段之長度;出現兩次之時刻**恆取較早者**,不讀現在,同一字串之結果不隨執行季節而異(改前以該時區於執行當下之偏移選較早或較晚者).由此:月檔該月起點落在重複時段者(`America/Havana`之2020-11-01 00:00),起點之筆屬該月,讀回時合格(改前於冬季執行時整檔不合格).
- 直接下載之分段恆為`[本段起點, 下一段起點 − 1秒]`(毫秒,由`saveNative`之`range`給定,經`downloadDataDetail`之第8參數送出;不以`te`之字串換算):秋季重複之時段兩次出現皆在內,春季整段落在跳過之時段者(起點推移後不早於下一段起點)不請求;各段首尾相接,不缺、不重複.長度不等於名目時數者,應有筆數以`gridOpens`計.讀回時(`checkDataComplete`之末列、`readCsvOpens`中不晚於前一列者)以`time2ms`之第3參數`'later'`取較晚者,為其僅有之兩處用途.第二次出現之根不記入紀錄檔(`from`為牆鐘字串,讀回即成第一次出現),缺漏時該段每次重抓.守門:`api-dstTimeZone` DT4~DT7.
- 站點:`Grep "ms2time\(|ms2tag\(|time2ms\(" src`——`aggregateData.mjs`、`aggregateFunding.mjs`、`aggregateMetrics.mjs`、`checkDataComplete.mjs`、`downloadData.mjs`、`downloadFunding.mjs`、`downloadMetrics.mjs`、`gaps.mjs`、`monthStore.mjs`、`saveData.mjs`、`saveFunding.mjs`、`saveMetrics.mjs`、`syncData.mjs`、`syncFunding.mjs`、`syncMetrics.mjs`共15檔;`Grep "datems2strTZ|time2msTZ" src`只在`timeZone.mjs`.
- 不改之站點(`Grep "from 'dayjs" src`只剩此檔):`opts.mjs`之`isDayStart`,只在`'1970-01-01'`時換算,且只用結果之正負.全部IANA時區為主機×全部IANA時區與固定偏移為目標×現在為冬與夏,共356,972組,與`time2ms`之判定0差異,無缺陷可改.
- 改動本模組時之對拍(與1.0.107之dayjs寫法比;主機取無日光節約者如`Asia/Taipei`,現在分別設於冬季與夏季):格式化逐值相同;解析之差異只有兩類,其餘須逐值相同.①目標時區重複時段內之時刻(改為恆取較早者);②目標時區有日光節約或改過基準偏移者,切換處附近少數牆鐘字串原解為差1小時,現為正確——2017~2027年各切換處前後30小時所見者:`America/Godthab`(同`America/Nuuk`)2017~2023年春季切換日23時(現在為夏季)、`America/Ojinaga` 2017~2022年春季切換日03時(現在為夏季)、`America/Scoresbysund` 2017~2023年秋季切換前一日23時(現在為2024-03-31以後之冬季).有差異者逐筆換算回牆鐘,以獨立之時區實作(如`Temporal`)判哪一邊正確,不以「與舊值相同」為準.
- 測試:`unit-timeZone` TZ1~TZ7;`api-hostTimeZone` HT1~HT14(7個主機時區各一子行程,先斷言偏移已生效,逐站點與UTC主機之期望值相同;HT9b釘住`1m`各段一段一檔,含改前寫到同一檔之兩組分段)、HT15(現在固定於冬季與夏季各一子行程,先斷言目標時區之偏移不同,重複時段之結果相同:起訖與檔名取較早者,末列之收棒取較晚者);`unit-monthStore` MS5~MS7;`unit-checkDataComplete` U7b;`api-dstTimeZone` DT1~DT7(DT4、DT5為切換處之各段首尾相接且各根不缺不重複,DT6為第二次出現期間之即時同步,DT7為該時段內之缺根).新增站點者於`test/tools/hostTzChild.mjs`加一項(主機時區者加於`sites`,季節者加於`seasonSites`).
