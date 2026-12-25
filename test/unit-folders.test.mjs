import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { ensureFolder } from '../src/folders.mjs'


//規格: sgud/rule/rulebook.md W36(資料夾之建立: 資料夾可為目錄連結, 一律跟進連結; 建不起來即以固定訊息拋錯, 先於任何連網); 資料夾之列舉(目錄連結、檔案、不存在、懸空之連結)見unit-monthStore之MS13
//以真實之目錄連結(Windows 為 junction, 其他平台為符號連結)實跑; 暫存於 test/_tmp/unit-folders/(測試後先拆連結再刪除)

let fdRoot = path.resolve('./test/_tmp/unit-folders')
let MSG = 'failed to create the data folder'

//link, 建立指向 target 之目錄連結(junction 之目標須為絕對路徑)
let link = (target, fp) => {
    fs.symlinkSync(path.resolve(target), fp, 'junction')
    //前提: 確為連結(realpath 與路徑不同)
    assert.notStrictEqual(fs.realpathSync.native(fp).toLowerCase(), path.resolve(fp).toLowerCase(), '前提: 確為目錄連結')
}

//unlink, 只拆連結本身(不動其目標)
let unlink = (fp) => {
    try {
        fs.rmdirSync(fp)
    }
    catch (err) {
        fs.unlinkSync(fp)
    }
}

let msgOf = (m) => (err) => err.message === m


describe('unit-folders', function() {

    before(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
    })

    after(function() {
        //先拆連結, 再刪除(遞迴刪除前不留連結)
        for (let n of fs.readdirSync(fdRoot)) {
            let p = path.join(fdRoot, n)
            if (fs.realpathSync.native(p).toLowerCase() !== p.toLowerCase()) {
                unlink(p)
            }
        }
        fs.rmSync(fdRoot, { recursive: true, force: true })
        try {
            let fdTmp = path.dirname(fdRoot)
            if (fs.existsSync(fdTmp) && fs.readdirSync(fdTmp).length === 0) {
                fs.rmdirSync(fdTmp)
            }
        }
        catch (err) {
            if (err.code !== 'ENOTEMPTY' && err.code !== 'ENOENT') {
                throw err
            }
        }
    })

    it('FD2 ensureFolder: 已是資料夾(含目錄連結)者不動; 不存在者建立(含上層); 路徑為檔案或上層為檔案即拋固定訊息(不帶路徑、不回顯)', function() {
        //W36: 建不起來即以固定訊息拋錯, 使呼叫端於任何連網或寫檔之前失敗
        let real = path.join(fdRoot, 'fd2-real')
        fs.mkdirSync(real, { recursive: true })
        fs.writeFileSync(path.join(real, 'keep.txt'), 'k')
        let lk = path.join(fdRoot, 'fd2-link')
        link(real, lk)
        assert.strictEqual(ensureFolder(lk), undefined)
        assert.strictEqual(fs.readFileSync(path.join(real, 'keep.txt'), 'utf8'), 'k', '連結指向之內容不動')
        assert.strictEqual(fs.realpathSync.native(lk).toLowerCase(), path.resolve(real).toLowerCase(), '連結仍為連結(未被取代)')
        //不存在: 含上層
        let deep = path.join(fdRoot, 'fd2-new', 'a', 'b')
        ensureFolder(deep)
        assert.strictEqual(fs.statSync(deep).isDirectory(), true)
        ensureFolder(deep) //已存在者再呼叫不拋
        //經連結之子路徑
        ensureFolder(path.join(lk, 'sub'))
        assert.strictEqual(fs.statSync(path.join(real, 'sub')).isDirectory(), true, '於連結指向之資料夾內建立')
        //路徑為檔案
        let file = path.join(fdRoot, 'fd2-file')
        fs.writeFileSync(file, 'SECRET-CONTENT')
        for (let fp of [file, path.join(file, 'sub'), path.join(file, 'a', 'b')]) {
            assert.throws(() => ensureFolder(fp), msgOf(MSG), fp)
            assert.throws(() => ensureFolder(fp), (err) => !err.message.includes('fd2-file') && !err.message.includes(fdRoot), '訊息不帶路徑')
        }
        assert.strictEqual(fs.readFileSync(file, 'utf8'), 'SECRET-CONTENT', '檔案不被動')
        unlink(lk)
    })

    it('FD3 ensureFolder: 指向已不存在之目標之連結視為建不起來(不當成存在, 不靜默改建)', function() {
        //W36: 一律跟進連結; 懸空之連結既非資料夾亦建不起來, 以固定訊息拋
        let gone = path.join(fdRoot, 'fd3-gone')
        fs.mkdirSync(gone)
        let lk = path.join(fdRoot, 'fd3-link')
        link(gone, lk)
        fs.rmdirSync(gone)
        assert.strictEqual(fs.existsSync(lk), false, '前提: 連結之目標已不存在')
        assert.throws(() => ensureFolder(lk), msgOf(MSG))
        unlink(lk)
    })

})
