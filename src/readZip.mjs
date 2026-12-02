import zlib from 'zlib'


//讀取只含一個檔之zip(內部使用; 幣安公開資料檔 data.binance.vision 之日檔): 不依賴第三方套件, 以Node內建之zlib解壓; 只收結構完整、未加密、未分卷、壓縮方式為儲存(0)或deflate(8)者, 解壓後之長度與CRC32須與中央目錄所記相同(ZIP64不支援)


//CRC_TABLE, CRC32(IEEE 802.3, 反射多項式0xEDB88320)之查表
let CRC_TABLE = (() => {
    let t = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
        let c = n
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
        }
        t[n] = c
    }
    return t
})()


/**
 * 計算位元組之CRC32(內部使用；同zip之CRC-32，與Node 22.2以上之zlib.crc32相同)。
 *
 * @function crc32
 * @param {Buffer} buf - 位元組
 * @returns {Number} 回傳0~4294967295之整數
 */
let crc32 = (buf) => {
    let c = -1
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    }
    return (c ^ -1) >>> 0
}


let SIG_EOCD = 0x06054b50
let SIG_CD = 0x02014b50
let SIG_LOCAL = 0x04034b50


/**
 * 讀取只含一個檔之zip(內部使用)。
 * 合格之條件：Buffer；中央目錄結尾(EOCD)位於檔尾(其後只有其註解)；單一磁碟、只有一個項目；中央目錄與本機標頭之簽章正確且位於檔內，資料區位於中央目錄之前；未加密(旗標第0位元為0)；壓縮方式為0(儲存，壓縮前後同長)或8(deflate)；解壓後之長度不超過limitBytes且等於中央目錄所記；CRC32與中央目錄所記相同。ZIP64(大小或位移記為0xFFFFFFFF)不支援：由上列之範圍與長度之檢查判為不合格(不另判)。
 * 不合格(含截斷、損毀、解壓失敗、解壓後超過上限)時回傳null，不拋錯；解壓時以maxOutputLength限制輸出，免得以高壓縮比之內容耗盡記憶體。
 *
 * @function readZipSingle
 * @param {Buffer} buf - zip之位元組
 * @param {Number} limitBytes - 解壓後之長度上限(位元組)
 * @returns {Object|null} 合格時回傳 { name, data }，name為項目之名稱(UTF-8)，data為解壓後之位元組(Buffer)；不合格時回傳null
 */
let readZipSingle = (buf, limitBytes) => {
    if (!Buffer.isBuffer(buf) || buf.length < 22) {
        return null
    }

    //e, EOCD(自檔尾往前找, 註解至多65535位元組)
    let e = -1
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
        if (buf.readUInt32LE(i) === SIG_EOCD) {
            e = i
            break
        }
    }
    if (e < 0) {
        return null
    }
    let disk = buf.readUInt16LE(e + 4)
    let diskCd = buf.readUInt16LE(e + 6)
    let nDisk = buf.readUInt16LE(e + 8)
    let n = buf.readUInt16LE(e + 10)
    let cdSize = buf.readUInt32LE(e + 12)
    let cdOff = buf.readUInt32LE(e + 16)
    let commentLen = buf.readUInt16LE(e + 20)
    if (disk !== 0 || diskCd !== 0 || nDisk !== 1 || n !== 1 || e + 22 + commentLen !== buf.length || cdOff + cdSize > e || cdSize < 46) {
        return null
    }

    //中央目錄之項目
    let p = cdOff
    if (buf.readUInt32LE(p) !== SIG_CD) {
        return null
    }
    let flags = buf.readUInt16LE(p + 8)
    let method = buf.readUInt16LE(p + 10)
    let crc = buf.readUInt32LE(p + 16)
    let csize = buf.readUInt32LE(p + 20)
    let usize = buf.readUInt32LE(p + 24)
    let nlen = buf.readUInt16LE(p + 28)
    let xlen = buf.readUInt16LE(p + 30)
    let clen = buf.readUInt16LE(p + 32)
    let lho = buf.readUInt32LE(p + 42)
    if ((flags & 1) !== 0 || (method !== 0 && method !== 8)) {
        return null
    }
    if (usize > limitBytes) {
        return null
    }
    if (p + 46 + nlen + xlen + clen > cdOff + cdSize) {
        return null
    }
    let name = buf.toString('utf8', p + 46, p + 46 + nlen)

    //本機標頭與資料(須位於中央目錄之前)
    if (lho + 30 > cdOff || buf.readUInt32LE(lho) !== SIG_LOCAL) {
        return null
    }
    let st = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28)
    if (st + csize > cdOff) {
        return null
    }
    let body = buf.subarray(st, st + csize)
    let data = null
    if (method === 0) {
        data = body //壓縮前後同長: 與usize不同者由下方之長度檢查判為不合格
    }
    else {
        try {
            data = zlib.inflateRawSync(body, { maxOutputLength: Math.max(1, usize) })
        }
        catch (err) {
            return null
        }
    }
    if (data.length !== usize || crc32(data) !== crc) {
        return null
    }
    return { name, data }
}


export { crc32, readZipSingle }
export default readZipSingle
