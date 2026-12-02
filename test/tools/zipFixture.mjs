import zlib from 'zlib'


//測試用之zip產生器(只供測試): 以Node內建zlib之deflateRawSync與crc32(Node 22.2以上)組出zip, 不經被測之readZip.mjs, 作為獨立之對照
//makeZip(entries, opt): entries為 [{ name, data(Buffer或字串), method(8或0, 預設8) }]; opt可植入各種損毀(供不合格之案)


let u16 = (v) => {
    let b = Buffer.alloc(2)
    b.writeUInt16LE(v)
    return b
}
let u32 = (v) => {
    let b = Buffer.alloc(4)
    b.writeUInt32LE(v >>> 0)
    return b
}


/**
 * 組出zip之位元組。
 *
 * @param {Array} entries - [{ name, data, method }]
 * @param {Object} [opt={}] - { flags(一般用途旗標), crcDelta(CRC加此值), usizeDelta(中央目錄所記之解壓長度加此值), method(覆寫中央目錄之壓縮方式), zip64(大小記為0xFFFFFFFF), comment(檔尾註解), nDisk(EOCD之本磁碟項目數覆寫), badLocalSig, badCdSig }
 * @returns {Buffer} 回傳zip之位元組
 */
let makeZip = (entries, opt = {}) => {
    let locals = []
    let cds = []
    let off = 0
    for (let en of entries) {
        let raw = Buffer.isBuffer(en.data) ? en.data : Buffer.from(en.data, 'utf8')
        let method = en.method === undefined ? 8 : en.method
        let comp = method === 8 ? zlib.deflateRawSync(raw) : raw
        let name = Buffer.from(en.name, 'utf8')
        let crc = (zlib.crc32(raw) + (opt.crcDelta || 0)) >>> 0
        let flags = opt.flags || 0
        let csize = opt.zip64 ? 0xffffffff : comp.length
        let usize = opt.zip64 ? 0xffffffff : raw.length + (opt.usizeDelta || 0)
        let lh = Buffer.concat([u32(opt.badLocalSig ? 0x04034b51 : 0x04034b50), u16(20), u16(flags), u16(method), u16(0), u16(0x21), u32(crc), u32(csize), u32(usize), u16(name.length), u16(0), name])
        locals.push(lh, comp)
        let cmethod = opt.method === undefined ? method : opt.method
        cds.push(Buffer.concat([u32(opt.badCdSig ? 0x02014b51 : 0x02014b50), u16(20), u16(20), u16(flags), u16(cmethod), u16(0), u16(0x21), u32(crc), u32(csize), u32(usize), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(off), name]))
        off += lh.length + comp.length
    }
    let cd = Buffer.concat(cds)
    let comment = Buffer.from(opt.comment || '', 'utf8')
    let n = entries.length
    let eocd = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(opt.nDisk === undefined ? n : opt.nDisk), u16(n), u32(cd.length), u32(off), u16(comment.length), comment])
    return Buffer.concat([...locals, cd, eocd])
}


export { makeZip }
export default makeZip
