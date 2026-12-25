import path from 'path'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'


//資料夾之建立與檔案名稱(內部使用; 分段檔、合併檔、月檔、缺根紀錄之各資料夾共用): 資料夾可為目錄連結(符號連結、junction), 一律跟進連結; 不另做是否存在之判定(判定為否與讀不到狀態分不開, 會使已下載之資料從頭重抓): 列舉者直接列舉並分辨錯誤碼(monthStore.mjs之listMonthTags)


/**
 * 確保資料夾存在(內部使用)：已是資料夾(含指向資料夾之連結)者不動，不存在者建立(含上層)；建不起來(路徑為檔案、上層為檔案、無權限、磁碟已滿等)即拋固定訊息'failed to create the data folder'(不帶路徑，系統錯誤碼設於err.code)，使呼叫端於任何連網或寫檔之前失敗。
 *
 * @function ensureFolder
 * @param {String} fd - 資料夾路徑
 * @returns {undefined} 無回傳值
 */
let ensureFolder = (fd) => {
    //fsCreateFolder於followLink為true時, 已是資料夾(含指向資料夾之連結)者回傳success而不動, 不另做存在判定
    chkFsResult(fsCreateFolder(fd, { followLink: true }), 'failed to create the data folder')
}


/**
 * 印出訊息所用之檔案名稱(內部使用)：'<name>/<type>/<資料夾名>/<檔名>'，不含根資料夾之路徑。分段檔、缺根紀錄檔、月檔之資料夾恰於根資料夾下三層，故取資料夾路徑之末三段。
 *
 * @function nameOf
 * @param {String} fd - 檔案所在資料夾之絕對路徑(path.resolve所得)
 * @param {String} fn - 檔名
 * @returns {String} 回傳以'/'分隔之相對名稱
 */
let nameOf = (fd, fn) => {
    return [...fd.split(path.sep).slice(-3), fn].join('/')
}


export { ensureFolder, nameOf }
export default ensureFolder
