import fs from 'fs'
import get from 'lodash-es/get.js'
import fsGetEntryKind from 'wsemi/src/fsGetEntryKind.mjs'
import fsReadText from 'wsemi/src/fsReadText.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'


//資料檔之狀態與內容之讀取(內部使用; 分段檔、合併檔、月檔、缺根紀錄檔共用之單一實作): 「不存在」與「讀不到」(權限、占用、開檔數過多等)分開, 讀不到者一律以固定訊息拋(不帶路徑, 系統錯誤碼於err.code), 不得當成不存在;
//當成不存在會使既有資料被整檔重抓覆寫、刪除, 或把既有之根登錄為缺根. wsemi之fsIsFile把兩者皆回false, 故本套件不用它


//MSG_STATE, MSG_READ, 讀不到狀態、讀不到內容之預設固定訊息
let MSG_STATE = 'failed to read the state of a data file'
let MSG_READ = 'failed to read a data file'

//isGone, 該錯誤是否為檔案不存在(判定種類之後、讀取之前被他行程刪除)
let isGone = (err) => get(err, 'code') === 'ENOENT'


/**
 * 路徑是否為一般檔案(內部使用)：不存在、資料夾、連結(不跟進)與其他特殊項目為false；讀不到狀態者拋固定訊息，不回傳false。
 *
 * @function isDataFile
 * @param {String} fp - 檔案路徑
 * @param {String} [msg='failed to read the state of a data file'] - 讀不到時之固定訊息
 * @returns {Boolean} 回傳是否為一般檔案
 */
let isDataFile = (fp, msg = MSG_STATE) => chkFsResult(fsGetEntryKind(fp), msg) === 'file'


/**
 * 取得檔案之狀態(內部使用；大小與修改時間)，供isDataFile為true者取用：檔案不存在(判定種類之後被他行程刪除)為null；其餘讀不到者拋固定訊息。
 *
 * @function statDataFile
 * @param {String} fp - 檔案路徑
 * @param {String} [msg='failed to read the state of a data file'] - 讀不到時之固定訊息
 * @returns {Object|null} 回傳fs.statSync之結果，不存在為null
 */
let statDataFile = (fp, msg = MSG_STATE) => {
    try {
        return fs.statSync(fp)
    }
    catch (err) {
        if (isGone(err)) {
            return null
        }
        return chkFsResult({ error: err }, msg) //必拋
    }
}


/**
 * 讀取檔案之文字(內部使用；utf-8)，供isDataFile為true者取用：檔案不存在(判定種類之後被他行程刪除)為null；其餘讀不到者拋固定訊息。
 *
 * @function readDataFile
 * @param {String} fp - 檔案路徑
 * @param {String} [msg='failed to read a data file'] - 讀不到時之固定訊息
 * @returns {String|null} 回傳檔案內容，不存在為null
 */
let readDataFile = (fp, msg = MSG_READ) => {
    let r = fsReadText(fp)
    if (isGone(r.error)) {
        return null
    }
    return chkFsResult(r, msg)
}


export { isDataFile, statDataFile, readDataFile }
