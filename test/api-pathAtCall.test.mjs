import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'


//規格: sgud/rule/rulebook.md W23(opt.fdData之相對路徑於呼叫或建立當時定案); README〈Breaking changes〉(晚於1.0.113)
//  切換工作目錄之案以子行程(tools/chdirChild.mjs)執行, 端點為該子行程於127.0.0.1之替身, 不連真實交易所


let fdRoot = path.resolve('./test/_tmp/api-pathAtCall')
let fpChild = fileURLToPath(new URL('./tools/chdirChild.mjs', import.meta.url))
let dayStart = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString().slice(0, 10)


//readTree, 資料夾內全部檔案與內容
let readTree = (fd) => fs.readdirSync(fd, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => path.join(d.parentPath, d.name))
    .sort()
    .map((fp) => [path.relative(fd, fp).replaceAll('\\', '/'), fs.readFileSync(fp, 'utf8')])


describe('api-pathAtCall', function() {

    let clean = () => fs.rmSync(fdRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    before(clean)
    after(clean)

    //run, 於甲夾執行一案, 乙夾之同名資料夾須逐位不變; 回傳結果與甲夾內之檔
    let iCase = 0
    let run = async (name, { form = 'rel', move = true } = {}) => {
        iCase++
        let A = path.join(fdRoot, String(iCase), 'A')
        let B = path.join(fdRoot, String(iCase), 'B')
        fs.mkdirSync(A, { recursive: true })
        fs.mkdirSync(path.join(B, 'data/T/price/1hr'), { recursive: true })
        fs.writeFileSync(path.join(B, 'data/T/price/1hr/keep.txt'), 'keep')
        let out = ''
        let err = ''
        let code = await new Promise((resolve, reject) => {
            let c = spawn(process.execPath, [fpChild, name, A, move ? B : '', form, dayStart], { windowsHide: true, timeout: 120000 })
            c.stdout.on('data', (v) => {
                out += v
            })
            c.stderr.on('data', (v) => {
                err += v
            })
            c.on('error', reject)
            c.on('close', resolve)
        })
        assert.equal(code, 0, err)
        let { r, moved } = JSON.parse(out.trim().split('\n').pop())
        assert.equal(moved, move)
        assert.deepEqual(readTree(B), [['data/T/price/1hr/keep.txt', 'keep']])
        return { r, files: readTree(A) }
    }

    for (let [name, want] of [
        ['syncData', []],
        ['syncFunding', []],
        ['syncMetrics', []],
        ['saveData', null],
        ['saveFunding', {}],
        ['saveMetrics', {}],
    ]) {

        it(`${name}: ${name.startsWith('sync') ? '建立後切換工作目錄才run' : '下載途中切換工作目錄'}, 資料仍寫入呼叫當時所指之資料夾, 所寫之檔與不切換者、給絕對路徑者相同`, async function() {
            let base = await run(name, { move: false })
            assert.ok(base.files.length > 0)
            assert.ok(base.files.every(([fn]) => fn.startsWith('data/T/price/')), base.files.map((v) => v[0]).join())
            if (want) {
                assert.deepEqual(base.r, want)
            }
            else {
                assert.ok(base.r.segments > 0, JSON.stringify(base.r)) //合併須讀回所下載之基礎週期
            }

            for (let way of [{ form: 'rel' }, { form: 'abs' }]) {
                let got = await run(name, way)
                assert.deepEqual(got.r, base.r, way.form)
                assert.deepEqual(got.files.map((v) => v[0]), base.files.map((v) => v[0]), way.form)
            }
        })

    }

})
