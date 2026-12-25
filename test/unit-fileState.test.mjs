import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { isDataFile, statDataFile, readDataFile } from '../src/fileState.mjs'
import { withFault, snap } from './tools/fsFault.mjs'


//規格: sgud/rule/rulebook.md W43(讀不到與不存在分開: 全部資料檔之狀態、大小與內容經src/fileState.mjs之單一實作讀取)
//各站點(月檔、缺根紀錄檔、分段檔、合併檔)之處置見 unit-monthStore 之 MS13~MS19、unit-gaps 之 U14~U18、unit-aggregateFolder 之 AF6~AF9、api-saveDataGaps 之 S25~S30、api-funding 之 F17、api-metrics 之 M14
//暫存於 test/_tmp/unit-fileState/(測試後先拆連結再刪除)

let fdRoot = path.resolve('./test/_tmp/unit-fileState')
let MSG_STATE = 'failed to read the state of a data file'
let MSG_READ = 'failed to read a data file'


describe('unit-fileState', function() {

    let fp = path.join(fdRoot, 'a.csv')
    let lk = path.join(fdRoot, 'link')

    before(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(path.join(fdRoot, 'folder'), { recursive: true })
        fs.writeFileSync(fp, '內容\nb', 'utf8')
        fs.symlinkSync(path.join(fdRoot, 'folder'), lk, 'junction')
    })

    after(function() {
        fs.rmdirSync(lk) //先拆連結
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

    it('FS1 isDataFile: 一般檔案為 true; 不存在、上層為檔案、資料夾、目錄連結為 false', function() {
        //W43: 除讀不到以外之判定照舊(只有一般檔案為是)
        assert.equal(isDataFile(fp), true)
        assert.equal(isDataFile(path.join(fdRoot, 'none.csv')), false, '不存在')
        assert.equal(isDataFile(path.join(fp, 'x')), false, '上層為檔案(ENOTDIR)')
        assert.equal(isDataFile(path.join(fdRoot, 'folder')), false, '資料夾')
        assert.equal(isDataFile(lk), false, '目錄連結')
    })

    it('FS2 讀不到狀態、大小、內容者皆拋固定訊息(不帶路徑, 錯誤碼於 err.code), 可由呼叫端指定訊息; 還原後照常', function() {
        //W43: 讀不到者不得回傳 false、null 或空內容
        for (let code of ['EPERM', 'EBUSY', 'EACCES', 'EMFILE']) {
            for (let [f, fn, msg0] of [[isDataFile, 'lstatSync', MSG_STATE], [statDataFile, 'statSync', MSG_STATE], [readDataFile, 'readFileSync', MSG_READ]]) {
                for (let [args, msg] of [[[fp], msg0], [[fp, 'failed to read something'], 'failed to read something']]) {
                    let w = withFault([{ fn, fp, code }], () => f(...args))
                    assert.deepEqual(w.hits, [1], `${fn} ${code} 前提: 命中`)
                    assert.equal(w.err === null ? null : w.err.message, msg, `${fn} ${code}`)
                    assert.equal(w.err.code, code)
                    assert.equal(w.err.path, undefined, '不帶路徑')
                }
            }
        }
        assert.equal(isDataFile(fp), true)
        assert.equal(statDataFile(fp).size, Buffer.byteLength('內容\nb'))
        assert.equal(readDataFile(fp), '內容\nb')
    })

    it('FS3 statDataFile 與 readDataFile: 檔案不存在(判定之後被他行程刪除)為 null, 不拋', function() {
        //W43: ENOENT 為不存在, 與讀不到分開
        let none = path.join(fdRoot, 'none.csv')
        assert.equal(statDataFile(none), null)
        assert.equal(readDataFile(none), null)
        for (let [f, fn] of [[statDataFile, 'statSync'], [readDataFile, 'readFileSync']]) {
            let w = withFault([{ fn, fp, code: 'ENOENT' }], () => f(fp))
            assert.deepEqual([w.hits, w.r, w.err], [[1], null, null], fn)
        }
        //空檔之內容為空字串, 不是 null
        let empty = path.join(fdRoot, 'empty.csv')
        fs.writeFileSync(empty, '')
        assert.equal(readDataFile(empty), '')
    })

    it('FS4 測試工具 withFault: 只令指定路徑、指定第幾次之呼叫失敗, 結束即還原(含拋錯與 reject)', async function() {
        //W43 之測試前提: 注入點之準確性與還原
        let real = [fs.lstatSync, fs.statSync, fs.readFileSync, fs.readdirSync]
        let cur = () => [fs.lstatSync, fs.statSync, fs.readFileSync, fs.readdirSync]
        let before = snap(fdRoot)
        let w = withFault([{ fn: 'readFileSync', fp, code: 'EPERM', from: 2, times: 1 }], () => [1, 2, 3].map(() => {
            try {
                return fs.readFileSync(fp, 'utf8')
            }
            catch (err) {
                return err.code
            }
        }))
        assert.deepEqual([w.r, w.hits, w.calls], [['內容\nb', 'EPERM', '內容\nb'], [1], [3]])
        assert.deepEqual(cur(), real)
        w = withFault([{ fn: 'lstatSync', fp, code: 'EPERM' }], () => fs.lstatSync(fp))
        assert.equal(w.err.code, 'EPERM')
        assert.deepEqual(cur(), real)
        w = await withFault([{ fn: 'readdirSync', fp: fdRoot, code: 'EPERM' }], async () => {
            await null
            return fs.readdirSync(fdRoot)
        })
        assert.deepEqual([w.err.code, w.hits], ['EPERM', [1]])
        assert.deepEqual(cur(), real)
        assert.deepEqual(snap(fdRoot), before)
    })

})
