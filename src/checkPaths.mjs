import path from 'path'
import isestr from 'wsemi/src/isestr.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'


//組成讀寫路徑之參數之檢測(內部使用; 全套件之單一判定, K線與資金費率之各入口共用); 判定與訊息為wsemi之chkPath('invalid <名稱>: must <規則>'且不帶輸入值), 本處只把其回傳之說明字串轉為拋錯


//SEGMENT, chkPath之路徑之一段之設定(判定同wsemi isFileName(v, { platform: 'win32', win32Strict: true }): 固定套Windows之嚴格規則而不依執行環境, 同一值於各平台之結果相同), 另拒純空白(含全形空白、不換行空白等, 會成為名稱看不見之資料夾)
let SEGMENT = Object.freeze({ segment: true, nonBlank: true })

//ROOT, chkPath之根資料夾路徑之設定: 不為純空白亦不含純空白之段(經path.resolve會成為名稱為空白之資料夾), 於Windows另拒其他程式無法開啟或刪除之名稱(任一段為不帶副檔名之保留裝置名, 或以點、空白結尾)與無從建立之上層(最末段以外之任一段含控制字元或<>:"|?*); 建夾時亦會被拒, 於此先於任何連網與建夾拒收
let ROOT = Object.freeze({ nonBlank: true, winName: true })


//checkStr, 一般參數: 非空字串
let checkStr = (v, name) => {
    if (!isestr(v)) {
        throw new Error(`invalid ${name}: must be a non-empty string`)
    }
}

//checkPathRoot, 根資料夾路徑(fdData): 判定為chkPath配ROOT(拒絕條件見saveData之〈根資料夾〉); 為使用端指定之路徑, 可含分隔字元與'..'
let checkPathRoot = (v, name) => {
    let msg = chkPath(v, name, ROOT)
    if (msg !== '') {
        throw new Error(msg)
    }
}

//checkPathName, 組成路徑之一段(name、type、readGaps之folder): 另須只指向上層資料夾內之一個項目, 即不含'/'與反斜線、不為'.'與'..'、不含控制字元與<>:"|?*(冒號含磁碟機代號, 如'D:'會使路徑離開根資料夾)、不為純空白、尾端非點或空白、不為Windows保留裝置名(大小寫不分, 含加副檔名者)
let checkPathName = (v, name) => {
    let msg = chkPath(v, name, SEGMENT)
    if (msg !== '') {
        throw new Error(msg)
    }
}

//readFdData, K線與資金費率函數之opt.fdData(決定寫入目標, 單一判定): 以wsemi之rd.strictPath取值與判定(判定同checkPathRoot; undefined與null視為未給, 用'./data'; 讀取拋錯即拋'invalid opt.fdData: must be a non-empty string'); 給了而無效即拋, 不改用預設(改用預設會使資料寫到使用端未預期之處); 檢測通過即轉為絕對路徑: 下載與定時同步於其後才寫檔, 其間工作目錄可能已切換
let readFdData = (rd) => {
    return path.resolve(rd.strictPath('fdData', './data', ROOT))
}


export {
    checkStr,
    checkPathRoot,
    checkPathName,
    readFdData
}
export default checkPathName
