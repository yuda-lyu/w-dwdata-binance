import get from 'lodash-es/get.js'
import isestr from 'wsemi/src/isestr.mjs'
import isFileName from 'wsemi/src/isFileName.mjs'


//組成讀寫路徑之參數之檢測(內部使用; 全套件之單一判定, K線與資金費率之各入口共用); 失敗訊息依'invalid <名稱>: must <規則>'且不帶輸入值


//SEGMENT_OPT, 路徑之一段之規則(wsemi isFileName): 固定套Windows之嚴格規則而不依執行環境, 同一值於各平台之結果相同
let SEGMENT_OPT = { platform: 'win32', win32Strict: true }


//checkStr, 一般參數: 非空字串
let checkStr = (v, name) => {
    if (!isestr(v)) {
        throw new Error(`invalid ${name}: must be a non-empty string`)
    }
}

//checkPathRoot, 根資料夾路徑(fdData): 非空字串且不含NUL; 為使用端指定之路徑, 可含分隔字元與'..'
let checkPathRoot = (v, name) => {
    checkStr(v, name)
    if (v.includes('\0')) {
        throw new Error(`invalid ${name}: must not contain a NUL character`)
    }
}

//checkPathName, 組成路徑之一段(name、type、readGaps之folder): 另須只指向上層資料夾內之一個項目, 即不含'/'與反斜線、不為'.'與'..'、不含控制字元與<>:"|?*(冒號含磁碟機代號, 如'D:'會使路徑離開根資料夾)、尾端非點或空白、不為Windows保留裝置名(大小寫不分, 含加副檔名者)
let checkPathName = (v, name) => {
    checkPathRoot(v, name)
    if (!isFileName(v, SEGMENT_OPT)) {
        throw new Error(`invalid ${name}: must be a single folder name (no path separators, not '.' or '..', no control characters or <>:"|?*, no trailing dot or space, not a Windows reserved device name)`)
    }
}

//readKlineFdData, K線函數之opt.fdData(決定寫入目標, 判定同資金費率): undefined與null視為未給(用'./data'); 給了而無效(非字串、空字串、含NUL、讀取拋錯)即拋, 不改用預設(改用預設會使資料寫到使用端未預期之處)
let readKlineFdData = (opt) => {
    let v = null
    try {
        v = get(opt, 'fdData')
    }
    catch (err) {
        throw new Error('invalid opt.fdData: must be a non-empty string')
    }
    if (v === undefined || v === null) {
        return './data'
    }
    checkPathRoot(v, 'opt.fdData')
    return v
}


export {
    checkStr,
    checkPathRoot,
    checkPathName,
    readKlineFdData
}
export default checkPathName
