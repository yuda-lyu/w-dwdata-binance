# 規則帳本:參數、選項、請求與檔案

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

### W23 組成儲存路徑之參數(單一判定,`src/checkPaths.mjs`)

- 呼叫端所給而組進讀寫路徑之值,於入口判定,無效即拒(async者reject、sync者throw),先於任何連網、建夾、寫檔、啟動計時器;訊息`invalid <名稱>: must <規則>`,不帶傳入之值.K線與資金費率之各入口共用同一判定,新增之入口或組成路徑之參數一律經此,不另寫判定.
- 判定與訊息只在wsemi`chkPath`(1.9.91起;`checkPathRoot`、`checkPathName`只把其回傳之說明字串轉為拋錯,不另寫判定).
- 路徑之一段(`checkPathName`,`chkPath(v, name, { segment: true, nonBlank: true })`;`nonBlank`拒全形空白、不換行空白等看不見之名稱):`name`、`type`(`saveData`、`syncData`、`saveFunding`、`syncFunding`、`readFunding`、`readGaps`)、`folder`(`readGaps`).依序:非空字串→不含NUL→`isFileName(v, { platform: 'win32', win32Strict: true })`(平台固定,各執行環境同一結果),即拒`/`、反斜線、`.`、`..`、控制字元、`<>:"|?*`(冒號含磁碟機代號,`'D:'`會使路徑離開根資料夾)、尾端點或空白、Windows保留裝置名(不分大小寫、含加副檔名者);不合格之訊息`invalid <名稱>: must be a single file or folder name (...)`.含`..`段者必含分隔字元,故由分隔字元之判定涵蓋;`a..b`、`..a`合格.
- 根資料夾(`checkPathRoot`,`chkPath(v, name, { nonBlank: true, winName: true })`:非空字串、任一段不全為空白(`'   '`會建出以空白命名之資料夾,第一輪BN10)且不含NUL;於Windows另不含不帶副檔名之保留裝置名或以點、空白結尾之段,最末段以外之段亦不含控制字元或`<>:"|?*`(建夾函數本會拒收,於入口先拒使其先於連網;與`..`相消之段不計);可含分隔字元與`..`):`readFunding`、`readGaps`之`fdData`(必要參數),K線與資金費率之`opt.fdData`(`readFdData(rd)`,單一函數:`saveData`、`syncData`、`saveFunding`、`syncFunding`).處置(輸入檢測規格§11〈寫入或刪除目標之路徑opt比照〉):以wsemi之`rd.strictPath('fdData', './data', ROOT)`(`ROOT`即上列之設定)取值與判定(只讀自有屬性、只讀一次;判定與訊息同`checkPathRoot`,皆為`chkPath`),`undefined`與`null`視為未給而用`./data`;讀取拋錯拒`must be a non-empty string`;給了而無效(非字串或空字串、全為空白、含NUL)即拒,不改用預設.
- 相對路徑於呼叫當時定案(2027-01-01):`readFdData(rd)`於檢測通過後以`path.resolve`轉成絕對路徑回傳,故`saveData`、`saveFunding`、`saveMetrics`於呼叫當時、`syncData`、`syncFunding`、`syncMetrics`於建立當時定案,同步函數每輪傳給下層者即絕對路徑.檢測在前:`path.resolve('')`即工作目錄.`..`以`path.resolve`消去(各平台一致,與原各組成處相同).`readFunding`、`readMetrics`、`readGaps`於同一段同步程式內組成路徑並讀取,不適用.已知界限:工作目錄本身之路徑含不合規之段(如全為空白之資料夾名)而`fdData`為相對路徑時,同步函數傳給下層之絕對路徑會被拒.測試:`api-pathAtCall`、`unit-checkPaths` P5、P7.
- `fdData`之拒絕條件只詳寫於`saveData`之JSDoc〈根資料夾〉一處,其餘各處之JSDoc同一句`儲存的根資料夾路徑(拒絕條件見saveData之〈根資料夾〉)`指向它;判定有變只改該處.盤點:`Grep "\} \[?(opt\.)?fdData" src`(9處:`saveData`、`syncData`、`saveFunding`、`readFunding`、`syncFunding`、`saveMetrics`、`readMetrics`、`syncMetrics`、`readGaps`各1),皆含該句.
- 檢查之值即使用之值:`saveData`只讀`opt.fdData`一次,傳給`saveNative`與`aggregateData`之路徑.
- 不屬本規則:`symbol`、`endpoint`(只進請求)、`interval`(週期表白名單)、`dayStart`(進資料夾名前經`isDayStart`,只收`YYYY-MM-DD`)、分段與月檔之tag(由時刻或檔名之正則得出).
- 盤點:`Grep "checkPathName\(|checkPathRoot\(|readFdData\(" src`:定義於`checkPaths.mjs`;呼叫於`saveData.mjs`(name、type、opt.fdData)、`syncData.mjs`(同)、`gaps.mjs`之`readGaps`(四參數)、`saveFunding.mjs`(`saveFunding`之name、type、opt.fdData;`readFunding`之三參數)、`syncFunding.mjs`(name、type、opt.fdData).`Grep "path\.(resolve|join)\(" src`:各組成處之參數皆來自上列已檢之值或程式常數.`Grep "chkPath\(|isFileName" src`只在`checkPaths.mjs`(`chkPath`).
- 測試:`unit-checkPaths` P1~P5(類別全集、窮舉短字串之落點不離根、各平台同一判定、`opt.fdData`之未給與無效、只讀自有屬性一次、opt非一般物件經`rd.strict`即拒)、P5b(訊息與`chkPath`逐字相同)、P7(根資料夾之Windows名稱);`api-entrances` N1~N4、N2b~N2d(入口×參數×各類值、零副作用、`undefined`與`null`寫到`<工作目錄>/data`、合格值落點、只讀一次);`unit-gaps` U7;`unit-funding` U7b;`api-funding` F13b.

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

### W36 資料夾之建立與列舉(`src/folders.mjs`、`src/monthStore.mjs`;2026-12-22)

- 資料夾可為目錄連結(符號連結、junction),一律跟進連結.不另判定資料夾是否存在(判定為否與讀不到狀態分不開,W43):列舉者直接列舉並分辨錯誤碼(`listMonthTags`);建立一律`ensureFolder(fd)`:已是資料夾(含指向資料夾之連結)者不動,不存在才`chkFsResult(fsCreateFolder(fd, { followLink: true }), 'failed to create the data folder')`,建不起來(上層為檔案、懸空連結、無權限)即以固定訊息拒絕(不帶路徑,系統錯誤碼設於`err.code`;wsemi 1.9.128起,該路徑為一般檔案或懸空連結者亦有代碼`ENOTDIR`,狀態讀不到(`lstat`遭拒)者亦拒絕而不再照常往下),**先於任何連網與寫檔**.`opt.fdData`指向一般檔案者同(建夾即失敗).
- 會下載而寫檔之入口皆於掃描與請求之前建夾,沒有任何資料時亦留下空資料夾;不得等有資料要寫才建(建不起來者每次皆白下載).
- 站點(`Grep "ensureFolder\(" src`,6處):`saveData.mjs`(`saveData`之合併路徑、`saveNative`)、`saveFunding.mjs`、`saveMetrics.mjs`、`aggregateData.mjs`(合併之輸出夾)、`monthStore.mjs`(`mergeMonth`;入口已建,此處供執行中資料夾被移除者重建);`Grep "fsCreateFolder\(" src`只在`folders.mjs`(1處);`Grep "fsIsFolder" src`為0.同檔之`nameOf(fd, fn)`為訊息內檔案之名稱(末三段資料夾加檔名,不含根資料夾),見W42.
- 測試:`unit-folders` FD2、FD3(真junction、懸空連結、上層為檔案);`unit-monthStore` MS9、MS10、MS13(列舉:實體資料夾、junction、檔案、不存在、懸空連結);`api-saveDataWrite` SW1、SW2;`api-funding` F13、F18;`api-metrics` M15.

### W37 寫入之原子性與寫檔失敗(分段檔、合併檔、月檔、紀錄檔;2026-12-22)

- 寫檔一律`chkFsResult(fsWriteTextAtomic(fp, text), '<固定訊息>')`(wsemi:同夾暫存檔`<目標>.<pid>-<時間36進位>-<隨機4>.tmp`以`wx`建立、寫入、`renameSync`;占用類錯誤EBUSY、EPERM、EACCES有界重試3次,等待為**同步阻塞**(50×n毫秒),本套件為排程批次工具,可接受;目標須不存在或一般檔,資料夾占位得`EISDIR`(wsemi 1.9.128起;原為字串錯誤、無代碼));刪除一律`chkFsResult(fsDeleteFileSafe(fp), '<固定訊息>')`(目標不存在視為成功).訊息固定、不帶路徑,系統錯誤碼設於`err.code`;暫存檔不被當成分段或月檔(分段只讀`.csv`、月檔以名稱正則).檔案內容、檔名與改前逐字相同.
- **以修改時間作判定者,修改時間須先設好才就位**:分段檔之修改時間為擷取時刻(決定末根是否已定稿),`saveData.mjs`之`saveSegment`先寫同夾暫存檔、`utimesSync`設為請求時刻,再`fsRenameFileSafe(…, { overwrite: true })`就位(改名保留修改時間);任一步失敗即清除暫存檔並拋,既有之檔不動.先就位再設者,設定失敗或其間行程結束時留下較晚之時刻,日後把未收棒之末根當成已定稿.
- 刻意不套:合併檔(`aggregateData.mjs`)仍於就位後設為現在——其修改時間只用於與基底比較以決定是否重算,設定失敗時檔案本已帶寫入時刻(即現在),判定不變;月檔與紀錄檔不以修改時間判定.
- 固定訊息:分段檔`failed to write the segment file`、設定修改時間`failed to set the modification time of the segment file`、合併檔`failed to write the aggregated segment file`與`failed to set the modification time of the aggregated segment file`、月檔`failed to write the month file`、刪月檔`failed to remove the month file`、紀錄檔`failed to write the gap record file`與`failed to delete the gap record file`.
- **寫檔失敗不得被當成成功**(P2):`saveData`之分段檔寫入失敗(含設定修改時間失敗)時,印`can not save file <name>/<type>/<資料夾名>/<檔名> (<錯誤類別與代碼>)`(W42),記下**第一個**錯誤,其餘分段照常處理、缺根紀錄照常更新,全部處理完後以該錯誤reject;已寫成之分段保留,重跑補齊.更新紀錄時讀不到分段檔者同此作法(印`can not read file`,與寫檔失敗共用「第一個錯誤」;W43).合併檔寫入失敗以`aggregateData`拋出之錯誤使`saveData`reject.紀錄檔(`_gaps.json`)為快取性質,寫入失敗只印同格式之一行、不使呼叫reject.資金費率與metrics之月檔寫入失敗維持既有`saveError`/`complete: false`/`failed[kind: 'saveError']`模型(不reject).
- 站點:`Grep "fsWriteTextAtomic\(|fsDeleteFileSafe\(|fsRenameFileSafe\(" src`:`saveData.mjs`(`saveSegment`:寫入1、改名1、清除暫存檔1)、`aggregateData.mjs`(合併檔1)、`monthStore.mjs`(月檔寫入1、刪除1)、`gaps.mjs`(紀錄檔寫入1、刪除1);`Grep "writeFileSync|renameSync|unlinkSync|rmSync" src`為0(`utimesSync`另計,見上).
- 測試:`api-saveDataWrite` SW3(占位資料夾,`EISDIR`)、SW4(EBUSY之`err.code`、原內容保留、無暫存殘留)、SW5(暫存名、`utimes`套在暫存檔、就位當下之修改時間)、SW8(合併檔寫入失敗與修改時間設不了)、SW9(分段檔修改時間設不了者不就位);`api-saveDataGaps` S27、S27b(首個錯誤);`api-saveData` I13;`unit-gaps` U9;`unit-monthStore` MS11、MS12.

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
| `timeStart`、`timeEnd`(`downloadData`) | 資料範圍 | 否 | 否 | 是 | 拒(不存在之日期時刻、ISO形式以外之寫法;W38) | 進位為別一天;寬鬆寫法照收 |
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

- 測試(資料驅動,逐鍵×〔未給、`null`、合法、數字字串、`0`、負數、小數、`Infinity`、`NaN`、`'0x10'`、非數字、超出上限〕):`unit-optionMatrix` OM1(一般整數鍵9組)、OM2(嚴格整數鍵4組,訊息逐字且不帶值)、OM3(`useResetGaps`)、OM4~OM6(`checkDataComplete`之`mtimeMs`、`timeGrace`、`timeZone`)、OM7(嚴格鍵×`saveData`與`syncData`:先於連網與建夾)、OM8(`saveData`之`timeGrace`經乾跑之待抓清單)、OM9(`timeBudget`經本機假交易所之請求數)、OM10(`syncData`建立不啟動計時器);`unit-optionNotice` ON1~ON7(`opt.debug === true`時一般鍵無效值之提示文字逐字,含`dataNum`、`dataSec`下限1之邊界;每鍵取「僅規格範圍判定下才被拒」之值,因同一tag與鍵每行程只警告一次);`api-saveDataGuards` G1~G6(嚴格鍵之訊息逐字,涵蓋`saveData`、`syncData`、`getIntervalPlan`、`checkDataComplete`)、`api-downloadDataOpts` DD1~DD5(`downloadData`之`timeZone`嚴格與時區名判定、`useConvertToCsv`與`useShowLog`之警告與生效、回應列之時間戳不合格者重試)、`api-saveDataHang` HG1(子行程乾跑,使分段迴圈之同步懸置以逾時現形)、`unit-intervalsHost` IH1~IH2(主機預設語系不影響偏移判讀;非整分偏移之時區拒絕)、`unit-timeText` TX1~TX5與`api-downloadDataTime` DT-A~DT-E(時間輸入之寫法、時差、存在與界線)、`unit-aggregateFolder` AF1~AF5(合併資料夾建立、檔案占用、連結、輸出內容與`utimesSync`引數)、`api-syncDataOrder` SO1~SO2(`syncData`建立時時區先於週期鍵之判定次序;dayStart須傳入週期計畫);既有之逐鍵案:`api-requestKlines` K11、`unit-gaps` U6、`unit-checkPaths` P6、`unit-funding` U8b.
- 新增選項時:先填本表(三句),再選`rd`或`rd.strict`系列,並於`unit-optionMatrix`加一列;`Grep "isp0int\|readIntOpt\|cint(" src`為0.

### W42 錯誤之印出

- 印出捕捉到之錯誤一律為固定前綴加wsemi`getDiagBriefErr(err, { format: 'text', nested: ['cause'] })`(`(<錯誤類別> <代碼>)`,無代碼者只有類別),不印錯誤物件、`err.message`、堆疊、本機路徑(系統錯誤之訊息含絕對路徑,Node印出錯誤物件時另列`path`).分段檔、缺根紀錄檔、月檔以`<name>/<type>/<資料夾名>/<檔名>`表示(`folders.mjs`之`nameOf(fd, fn)`單一實作:取資料夾路徑之末三段),不含根資料夾.
- 站點:`Grep "getDiagBriefErr\(" src`——`syncData.mjs`、`syncFunding.mjs`、`syncMetrics.mjs`(`can not sync ... for symbol[...]`)各1,`saveData.mjs`2(缺根紀錄檔之`can not save file`;分段檔之`can not save file`與`can not read file`共用`keepErr`)、`monthStore.mjs`2(`can not save file`、`can not remove file`).
- 盤點:`Grep "err\.message|err\.stack|, err\)" src`為0;`Grep "console\.log\(.*\berr\b" src`之各列(上列7處)皆含`getDiagBriefErr(`.請求失敗之`status[...] code[...]`訊息(W13、W17、W28)只印分類、狀態碼與代碼,不經捕捉之錯誤物件,不屬本條.
- 刻意不套:`opt.useShowLog`為`true`時之`not complete`訊息印分段檔之完整路徑(使用端要求之log,非錯誤).
- 測試(整行逐字):`api-syncErrorLog` SE1、SE2(訊息內植入之路徑與記號不得出現);`api-saveDataWrite` SW3、SW4(分段檔;SW4含代碼);`api-saveDataGaps` S24、S26(紀錄檔)、S27、S27b(`can not read file`);`unit-monthStore` MS4、MS11、MS12、MS16、MS17(含代碼);`api-funding` F12;`api-metrics` M9.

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
