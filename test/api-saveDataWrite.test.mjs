import assert from 'assert'
import fs from 'fs'
import path from 'path'
import http from 'http'
import saveData from '../src/saveData.mjs'
import downloadData from '../src/downloadData.mjs'
import timers from '../src/timers.mjs'
import { getIntervalPlan } from '../src/intervals.mjs'


//規格: sgud/rule/rulebook.md W36(資料夾之判定與建立)、W37(分段檔與合併檔之原子寫入與寫檔失敗)、W4(下載之回應須為合格之列)、W38(輸入之時間須為存在之日期時刻)、W42(分段檔寫入失敗之訊息)
//全程只連本機假交易所(listen(0)), 重試與節制之等待由 timers.sleep 注入(不真的等待); 暫存於 test/_tmp/api-saveDataWrite/(測試後先拆連結再刪除)

let fdRoot = path.resolve('./test/_tmp/api-saveDataWrite')
let D = 24 * 3600 * 1000
let ivMs = 4 * 3600 * 1000
let todayMs = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
let dayStartMs = todayMs - 20 * D //4hr之分段為8天: k=0,1,2(k=2為最新段, 起於今日往前4天)
let dayStart = new Date(dayStartMs).toISOString().slice(0, 10)
let segMs = 8 * D
let segStart = (k) => dayStartMs + k * segMs
let tagOf = (k) => new Date(segStart(k)).toISOString().replace(/[-:]/g, '').replace('T', '').slice(0, 14)
let SAVE_MSG = 'failed to write the segment file'

//假交易所
let reqs = []
let mode = { body: null } //body為字串時照回(測試無效回應)
let server = null
let ep = () => `http://127.0.0.1:${server.address().port}/api/v3/klines`
let sleepReal = timers.sleep

//rowOf, 一根(同交易所之回應形狀)
let rowOf = (o) => [o, '1.5', '2.5', '0.5', '1.25', '3', o + ivMs - 1, '4', 5, '6', '7', '0']

//csvOf, 對照之分段檔內容(UTC, 同 downloadData 之輸出; 末根為完整或含未收棒者由呼叫端控制 n)
let fmt = (ms) => new Date(ms).toISOString().slice(0, 19)

//opt, saveData 之選項
let optOf = (name, extra = {}) => ({ fdData: path.join(fdRoot, name), dayStart, timeZone: 'UTC', ...extra })
let fdOf = (name) => path.join(fdRoot, name, 'BTC', 'price', '4hr')

let quiet = async (f) => {
    let log = console.log
    let logs = []
    console.log = (...a) => {
        logs.push(a.map((v) => (v instanceof Error ? v.message : String(v))).join(' '))
    }
    try {
        return await f(logs)
    }
    finally {
        console.log = log
    }
}

//csvs, 資料夾內之分段檔(名稱遞增)與其餘項目
let csvs = (fd) => fs.readdirSync(fd).filter((n) => /^\d{14}\.csv$/.test(n)).sort()
let others = (fd) => fs.readdirSync(fd).filter((n) => !/^\d{14}\.csv$/.test(n)).sort()

//link, 建立目錄連結(junction)並確認確為連結
let link = (target, fp) => {
    fs.mkdirSync(path.dirname(fp), { recursive: true })
    fs.symlinkSync(path.resolve(target), fp, 'junction')
    assert.notStrictEqual(fs.realpathSync.native(fp).toLowerCase(), path.resolve(fp).toLowerCase(), '前提: 確為目錄連結')
}
let links = []


describe('api-saveDataWrite', function() {

    before(async function() {
        timers.sleep = async () => {}
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
        server = http.createServer((req, res) => {
            let u = new URL(req.url, 'http://127.0.0.1')
            let s = Number(u.searchParams.get('startTime'))
            let e = Number(u.searchParams.get('endTime'))
            reqs.push({ startTime: s, endTime: e, at: Date.now() })
            res.writeHead(200, { 'Content-Type': 'application/json' })
            if (typeof mode.body === 'string') {
                res.end(mode.body)
                return
            }
            let rows = []
            for (let o = Math.ceil(s / ivMs) * ivMs; o <= e && o <= Date.now() && rows.length < 1000; o += ivMs) {
                rows.push(rowOf(o))
            }
            res.end(JSON.stringify(rows))
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    })

    beforeEach(function() {
        reqs = []
        mode.body = null
    })

    after(async function() {
        timers.sleep = sleepReal
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
        //先拆連結, 再遞迴刪除(不穿過連結)
        for (let lk of links) {
            try {
                fs.rmdirSync(lk)
            }
            catch (err) {
                //已拆除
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

    it('SW1 儲存夾建不起來(根資料夾為檔案)時直接下載與合併皆以固定訊息 reject(不帶路徑), 先於任何連網, 檔案不被動', async function() {
        //W36(P1): 建夾之結果須檢查; 修前不檢查, 逐段下載後每段寫檔失敗, 最後仍 resolve
        let fp = path.join(fdRoot, 'sw1-file')
        fs.writeFileSync(fp, 'SECRET-CONTENT')
        for (let [id, key, tz] of [['直接下載', '4hr', 'UTC'], ['合併', '1day', 'Asia/Taipei']]) {
            await quiet(async () => {
                await assert.rejects(saveData('BTC', 'price', ep(), 'TESTUSDT', key, { fdData: fp, dayStart, timeZone: tz }), (err) => err.message === 'failed to create the data folder' && !err.message.includes('sw1-file'), id)
            })
            assert.strictEqual(reqs.length, 0, `${id} 先於任何連網`)
        }
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), 'SECRET-CONTENT')
    })

    it('SW2 儲存夾為目錄連結(junction)時視為存在: 直接下載與合併之各資料夾仍為連結, 資料寫入連結指向之資料夾, 第二輪只請求最新段', async function() {
        //W36(P1): 判定與建立一律跟進連結
        //直接下載
        let real = path.join(fdRoot, 'sw2-real')
        fs.mkdirSync(real, { recursive: true })
        let lk = fdOf('sw2')
        link(real, lk)
        links.push(lk)
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw2')))
        assert.deepStrictEqual(csvs(real), [tagOf(0), tagOf(1), tagOf(2)].map((v) => `${v}.csv`), '資料寫入連結指向之資料夾')
        assert.notStrictEqual(fs.realpathSync.native(lk).toLowerCase(), path.resolve(lk).toLowerCase(), '仍為連結')
        reqs = []
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw2')))
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [segStart(2)], '第二輪只請求最新段(舊段完整, 未被當成不存在而重抓)')
        //合併: 合併序列與基底之資料夾皆為連結
        let plan = getIntervalPlan('1day', { timeZone: 'Asia/Taipei', dayStart })
        assert.strictEqual(plan.mode, 'aggregate')
        let realAgg = path.join(fdRoot, 'sw2-real-agg')
        let realBase = path.join(fdRoot, 'sw2-real-base')
        fs.mkdirSync(realAgg, { recursive: true })
        fs.mkdirSync(realBase, { recursive: true })
        let lkAgg = path.join(fdRoot, 'sw2b', 'BTC', 'price', plan.key)
        let lkBase = path.join(fdRoot, 'sw2b', 'BTC', 'price', plan.baseKey)
        link(realAgg, lkAgg)
        link(realBase, lkBase)
        links.push(lkAgg, lkBase)
        let o = { fdData: path.join(fdRoot, 'sw2b'), dayStart, timeZone: 'Asia/Taipei' }
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '1day', o))
        assert.ok(csvs(realBase).length > 0 && csvs(realAgg).length > 0, '基底與合併之檔寫入連結指向之資料夾')
        let n1 = reqs.length
        reqs = []
        let before = csvs(realAgg).map((n) => fs.readFileSync(path.join(realAgg, n), 'utf8'))
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '1day', o))
        assert.ok(reqs.length < n1, `第二輪請求數(${reqs.length})少於第一輪(${n1})`)
        assert.deepStrictEqual(csvs(realAgg).map((n) => fs.readFileSync(path.join(realAgg, n), 'utf8')).slice(0, before.length - 1), before.slice(0, before.length - 1), '已合併之舊檔不變')
        for (let lk2 of [lkAgg, lkBase]) {
            assert.notStrictEqual(fs.realpathSync.native(lk2).toLowerCase(), path.resolve(lk2).toLowerCase(), '仍為連結')
        }
    })

    it('SW3 單一分段寫檔失敗(檔案路徑被資料夾占用)時不中斷其餘分段, 全部處理完後以固定訊息 reject(不帶路徑); 已寫成者保留, 解除後下一輪補齊', async function() {
        //W37(P2): 修前只印訊息並 continue, 整個呼叫仍 resolve
        let fd = fdOf('sw3')
        fs.mkdirSync(path.join(fd, `${tagOf(1)}.csv`), { recursive: true }) //以同名資料夾占用 k=1 之檔案路徑
        let logs = []
        await quiet(async (lg) => {
            logs = lg
            await assert.rejects(saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw3')), (err) => err.message === SAVE_MSG && !err.message.includes('sw3') && err.code === 'EISDIR')
        })
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [segStart(2), segStart(1), segStart(0)], '其餘分段照常請求')
        assert.deepStrictEqual(csvs(fd).filter((n) => fs.statSync(path.join(fd, n)).isFile()), [`${tagOf(0)}.csv`, `${tagOf(2)}.csv`], '已寫成之分段保留')
        assert.ok(fs.statSync(path.join(fd, `${tagOf(1)}.csv`)).isDirectory(), '占用之資料夾不被動')
        //W42: log之內容為檔案名稱之相對部分與錯誤類別及代碼(目標為資料夾者由wsemi給EISDIR), 不帶根資料夾之路徑
        assert.deepStrictEqual(logs.filter((v) => v.indexOf('can not save file') >= 0), [`can not save file BTC/price/4hr/${tagOf(1)}.csv (Error EISDIR)`])
        assert.deepStrictEqual(others(fd), [], '不留暫存檔')
        //解除後補齊
        fs.rmdirSync(path.join(fd, `${tagOf(1)}.csv`))
        reqs = []
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw3')))
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [segStart(2), segStart(1)], '只補缺之分段與最新段')
        assert.deepStrictEqual(csvs(fd).length, 3)
    })

    it('SW4 寫檔遇系統錯誤(占用 EBUSY, 重試用盡)時以固定訊息 reject 且錯誤碼於 code; 既有之分段檔維持原內容(原子寫入), 不留暫存檔', async function() {
        //W37(P2、P4): 原子寫入失敗時目標維持原內容; 修前就地覆寫, 目標被改寫且呼叫成功
        let fd = fdOf('sw4')
        fs.mkdirSync(fd, { recursive: true })
        let fp1 = path.join(fd, `${tagOf(1)}.csv`)
        let old = `${fmt(segStart(1))}, 1, 1, 1, 1, 1, ${fmt(segStart(1) + ivMs - 1)}, 1, 1, 1, 1`
        fs.writeFileSync(fp1, old, 'utf8') //不完整(只有1根)之舊檔, 本輪須重抓
        let rename0 = fs.renameSync
        fs.renameSync = (a, b) => {
            if (path.basename(String(b)) === path.basename(fp1)) {
                throw Object.assign(new Error(`busy ${a}`), { code: 'EBUSY' })
            }
            return rename0(a, b)
        }
        let logs = []
        try {
            await quiet(async (lg) => {
                logs = lg
                await assert.rejects(saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw4')), (err) => err.message === SAVE_MSG && err.code === 'EBUSY' && !err.message.includes(fd))
            })
        }
        finally {
            fs.renameSync = rename0
        }
        //W42: log之錯誤摘要含系統錯誤碼
        assert.deepStrictEqual(logs.filter((v) => v.indexOf('can not save file') >= 0), [`can not save file BTC/price/4hr/${tagOf(1)}.csv (Error EBUSY)`])
        assert.strictEqual(fs.readFileSync(fp1, 'utf8'), old, '目標維持原內容')
        assert.deepStrictEqual(others(fd), [], '不留暫存檔')
        assert.deepStrictEqual(csvs(fd), [`${tagOf(0)}.csv`, `${tagOf(1)}.csv`, `${tagOf(2)}.csv`], '其餘分段已寫成')
    })

    it('SW5 分段檔經同夾暫存檔再改名寫入: 修改時間設於暫存檔, 改名就位之當下即為請求前之時刻; 內容為各列以 \\n 相接, 完成後不留暫存檔', async function() {
        //W37(P4): 先寫暫存檔並設好其修改時間再改名; 分段檔就位後任一時刻之修改時間皆不晚於請求時刻; 內容逐字同修前
        let fd = fdOf('sw5')
        let writes = []
        let renames = [] //[來源, 目標, 改名前來源之修改時間]
        let utimes = []
        let wf = fs.writeFileSync
        let rn = fs.renameSync
        let ut = fs.utimesSync
        fs.writeFileSync = (p, ...a) => {
            writes.push(String(p))
            return wf(p, ...a)
        }
        fs.renameSync = (a, b) => {
            renames.push([String(a), String(b), fs.statSync(a).mtimeMs])
            return rn(a, b)
        }
        fs.utimesSync = (p, ...a) => {
            utimes.push(String(p))
            return ut(p, ...a)
        }
        let tBefore = Date.now()
        try {
            await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw5')))
        }
        finally {
            fs.writeFileSync = wf
            fs.renameSync = rn
            fs.utimesSync = ut
        }
        let segFiles = [0, 1, 2].map((k) => path.join(fd, `${tagOf(k)}.csv`))
        let inFd = (p) => path.dirname(path.resolve(p)).toLowerCase() === path.resolve(fd).toLowerCase()
        let segWrites = writes.filter((p) => inFd(p) && !/_gaps/.test(p))
        let same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
        assert.strictEqual(segWrites.length, 3)
        for (let p of segWrites) {
            assert.ok(/^\d{14}\.csv\..+\.tmp$/.test(path.basename(p)), `只寫暫存檔: ${path.basename(p)}`)
        }
        let segRenames = renames.filter(([, b]) => segFiles.some((f) => same(f, b)))
        assert.strictEqual(segRenames.length, 3)
        let reTmp = new RegExp(`^\\d{14}\\.csv\\.${process.pid}-[0-9a-z]+\\.tmp$`) //同一行程之各次寫入以亂數部分區分, 不得為空
        for (let [a, b, m] of segRenames) {
            assert.ok(reTmp.test(path.basename(a)) && path.basename(a).startsWith(path.basename(b)), `${path.basename(a)} -> ${path.basename(b)}`)
            let q = reqs[segFiles.findIndex((f) => same(f, b)) === 2 ? 0 : segFiles.findIndex((f) => same(f, b)) === 1 ? 1 : 2] //由新到舊請求
            assert.ok(m >= tBefore - 5 && m <= q.at + 5, `就位當下之修改時間不晚於請求時刻: ${path.basename(b)} mtime=${m} recv=${q.at}`)
        }
        assert.deepStrictEqual(utimes.filter((p) => inFd(p)).map((p) => path.resolve(p).toLowerCase()).sort(), segRenames.map(([a]) => path.resolve(a).toLowerCase()).sort(), '修改時間設於就位前之暫存檔')
        assert.deepStrictEqual(others(fd), ['_gaps.json'].filter((n) => fs.existsSync(path.join(fd, n))), '不留暫存檔')
        //內容: 自第一根起各列以 \n 相接, 欄位同修前(開始時間, 開高低收量, 結束時間, 成交金額, 筆數, 主動買量, 主動買額)
        for (let k of [0, 1]) {
            let rows = []
            for (let o = segStart(k); o < segStart(k + 1); o += ivMs) {
                rows.push([fmt(o), '1.5', '2.5', '0.5', '1.25', '3', fmt(o + ivMs - 1), '4', 5, '6', '7'].join(', '))
            }
            assert.strictEqual(fs.readFileSync(segFiles[k], 'utf8'), rows.join('\n'), `k=${k}`)
        }
        //修改時間為送出請求前之時刻(不晚於假交易所收到請求之時刻)
        for (let [k, f] of segFiles.entries()) {
            let q = reqs.find((v) => v.startTime === segStart(k))
            let m = fs.statSync(f).mtimeMs
            assert.ok(m >= tBefore - 5 && m <= q.at + 5, `k=${k} mtime=${m} recv=${q.at}`)
        }
    })

    it('SW6 回應含無效之列(空列、缺收盤時間、非時間戳)時整段視為無效, 不寫出任何分段檔(不得把空列轉成現在時刻之列)', async function() {
        //W4(BN): 各列須帶開盤與收盤時間之毫秒時間戳; 修前 [[]] 被轉成一列以現在時刻為時間、其餘欄為 undefined 之資料
        let bodies = [
            '[[]]',
            JSON.stringify([rowOf(segStart(2)), []]),
            JSON.stringify([[segStart(2), '1', '2', '0', '1', '3']]), //缺收盤時間
            JSON.stringify([['abc', '1', '2', '0', '1', '3', 'def', '4', 5, '6', '7', '0']]),
            JSON.stringify([[null, '1', '2', '0', '1', '3', null, '4', 5, '6', '7', '0']]),
            JSON.stringify([[segStart(2), '1', '2', '0', '1', '3', segStart(2) + 1.5, '4', 5, '6', '7', '0']]),
            JSON.stringify([[-1, '1', '2', '0', '1', '3', 5, '4', 5, '6', '7', '0']]),
        ]
        for (let [i, body] of bodies.entries()) {
            mode.body = body
            reqs = []
            let name = `sw6-${i}`
            let r = await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf(name)))
            assert.ok(reqs.length >= 1, `第${i}案 前提: 有請求`)
            assert.deepStrictEqual(csvs(fdOf(name)), [], `第${i}案 不寫出分段檔`)
            assert.ok(r.items.length >= 1)
            //downloadData 亦無資料(不回傳含現在時刻之列)
            let d = await quiet(() => downloadData(ep(), 'TESTUSDT', `${dayStart}T00:00:00`, `${dayStart}T08:00:00`, '4h', { timeZone: 'UTC' }))
            assert.strictEqual(d, undefined, `第${i}案 downloadData`)
        }
        //合格之回應照常寫出(對照)
        mode.body = null
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw6-ok')))
        assert.strictEqual(csvs(fdOf('sw6-ok')).length, 3)
    })

    it('SW7 時間須為存在之日期時刻: downloadData 之 timeStart、timeEnd 與 saveData 之 dayStart 為 2024-02-30、2023-02-29、13 月、25 時等進位後才存在者即拒(固定訊息), 先於任何連網; 閏日與ISO形式之各寫法照用, 斜線日期等不收', async function() {
        //W38(BN5): 時間函式庫會把 2024-02-30 靜默進位為 03-01, 改抓別一天之資料; 給了而無效即拒(資料口徑)
        let msg = (k) => `invalid ${k}: must be a date or time string YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss[.SSS]] (a time may end with Z or an offset such as +08:00) from 1970-01-01T00:00:00Z to 9999-12-31T23:59:59.999Z`
        let bad = ['2024/02/29', '2023/11/14', '2024-02-30T00:00:00', '2023-02-29T00:00:00', '2024-13-01T00:00:00', '2024-04-31T08:00:00', '2024-01-01T24:00:00', '2024-01-01T10:60:00', '2024-01-01T10:00:60', '2024-00-10T00:00:00', '2024-01-00T00:00:00', '2023/02/30', '2024-02-30 08:00:00']
        for (let v of bad) {
            reqs = []
            await assert.rejects(downloadData(ep(), 'TESTUSDT', v, '2024-03-05T00:00:00', '4h', { timeZone: 'UTC' }), (err) => err.message === msg('timeStart'), `timeStart ${v}`)
            await assert.rejects(downloadData(ep(), 'TESTUSDT', '2024-01-05T00:00:00', v, '4h', { timeZone: 'UTC' }), (err) => err.message === msg('timeEnd'), `timeEnd ${v}`)
            assert.strictEqual(reqs.length, 0, `${v} 先於任何連網`)
        }
        for (let v of ['2024-02-30', '2023-02-29', '2024-13-01', '2024-04-31']) {
            reqs = []
            await assert.rejects(saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', { fdData: path.join(fdRoot, 'sw7'), dayStart: v, timeZone: 'UTC' }), (err) => err.message === 'invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z', `dayStart ${v}`)
            assert.strictEqual(reqs.length, 0)
        }
        assert.strictEqual(fs.existsSync(path.join(fdRoot, 'sw7')), false, '不建夾')
        //合格: 閏日、月底、日期、時分、空白分隔
        for (let v of ['2024-02-29T00:00:00', '2024-02-29T23:59:59', '2023-12-31T23:59:59', '2024-01-01T00:00:00', '2023-11-14 08:00:00', '2023-11-14T08:00', '2023-11-14']) {
            reqs = []
            await quiet(async () => {
                await downloadData(ep(), 'TESTUSDT', v, '2024-03-05T00:00:00', '4h', { timeZone: 'UTC' })
            })
            assert.strictEqual(reqs.length, 1, `${v} 照用`)
        }
    })

    it('SW8 合併檔寫檔失敗(檔案路徑被資料夾占用)或修改時間設不了時, saveData 以固定訊息 reject(不帶路徑, 錯誤碼於 code), 占用之資料夾不被動, 解除後下一輪補齊', async function() {
        //W37(P2、P4): 合併檔同分段檔, 寫入失敗不得被當成成功
        let plan = getIntervalPlan('1day', { timeZone: 'Asia/Taipei', dayStart })
        let o = { fdData: path.join(fdRoot, 'sw8'), dayStart, timeZone: 'Asia/Taipei' }
        let fdAgg = path.join(fdRoot, 'sw8', 'BTC', 'price', plan.key)
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '1day', o))
        let names = csvs(fdAgg)
        assert.ok(names.length >= 1, `前提: 第一輪寫出合併檔(合併資料夾: ${fs.existsSync(fdAgg) ? fs.readdirSync(fdAgg).join(',') : '不存在'})`)
        let fp0 = path.join(fdAgg, names[0])
        let text0 = fs.readFileSync(fp0, 'utf8')
        //寫檔失敗: 以同名資料夾占用
        fs.rmSync(fp0)
        fs.mkdirSync(fp0)
        await quiet(async () => {
            await assert.rejects(saveData('BTC', 'price', ep(), 'TESTUSDT', '1day', o), (err) => err.message === 'failed to write the aggregated segment file' && !err.message.includes('sw8'))
        })
        assert.ok(fs.statSync(fp0).isDirectory(), '占用之資料夾不被動')
        assert.deepStrictEqual(others(fdAgg).filter((n) => n.endsWith('.tmp')), [], '不留暫存檔')
        //解除後補齊, 內容同第一輪
        fs.rmdirSync(fp0)
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '1day', o))
        assert.strictEqual(fs.readFileSync(fp0, 'utf8'), text0, '解除後補齊且內容相同')
        //修改時間設不了: 注入 utimesSync 拋 EPERM(只對合併資料夾內之檔)
        fs.rmSync(fp0)
        let ut = fs.utimesSync
        fs.utimesSync = (p, ...a) => {
            if (path.dirname(path.resolve(String(p))).toLowerCase() === path.resolve(fdAgg).toLowerCase()) {
                throw Object.assign(new Error(`denied ${p}`), { code: 'EPERM' })
            }
            return ut(p, ...a)
        }
        try {
            await quiet(async () => {
                await assert.rejects(saveData('BTC', 'price', ep(), 'TESTUSDT', '1day', o), (err) => err.message === 'failed to set the modification time of the aggregated segment file' && err.code === 'EPERM' && !err.message.includes('denied'))
            })
        }
        finally {
            fs.utimesSync = ut
        }
    })

    it('SW9 分段檔之修改時間設不了時: 該段不就位(既有之檔與其修改時間不變、原無檔者仍無檔、不留暫存檔), 以固定訊息 reject(不帶路徑, 錯誤碼於 code), 其餘分段照常處理; 下一輪必重抓', async function() {
        //W37(P2、P4): 修前檔案先就位再設修改時間, 設定失敗時以較晚之寫入時刻留存, 日後把未收棒之末根當成已定稿
        let fd = fdOf('sw9')
        fs.mkdirSync(fd, { recursive: true })
        let fp1 = path.join(fd, `${tagOf(1)}.csv`)
        let old = `${fmt(segStart(1))}, 1, 1, 1, 1, 1, ${fmt(segStart(1) + ivMs - 1)}, 1, 1, 1, 1`
        fs.writeFileSync(fp1, old, 'utf8') //不完整(只有1根)之舊檔; k=0無檔
        fs.utimesSync(fp1, new Date(segStart(1)), new Date(segStart(1)))
        let ut = fs.utimesSync
        fs.utimesSync = (p, ...a) => {
            let n = path.basename(String(p))
            if (path.dirname(path.resolve(String(p))).toLowerCase() === path.resolve(fd).toLowerCase() && (n.startsWith(tagOf(0)) || n.startsWith(tagOf(1)))) {
                throw Object.assign(new Error(`denied ${p}`), { code: 'EACCES' })
            }
            return ut(p, ...a)
        }
        try {
            await quiet(async () => {
                await assert.rejects(saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw9')), (err) => err.message === 'failed to set the modification time of the segment file' && err.code === 'EACCES' && !err.message.includes('denied') && !err.message.includes('sw9'))
            })
        }
        finally {
            fs.utimesSync = ut
        }
        assert.deepStrictEqual(csvs(fd), [`${tagOf(1)}.csv`, `${tagOf(2)}.csv`], '其餘分段已寫成, 設不了者不就位')
        assert.deepStrictEqual([fs.readFileSync(fp1, 'utf8'), fs.statSync(fp1).mtimeMs], [old, segStart(1)], '既有之檔與其修改時間不變')
        assert.deepStrictEqual(others(fd), [], '不留暫存檔')
        //可設定後之下一輪: 兩段皆重抓並補齊
        reqs = []
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw9')))
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [segStart(2), segStart(1), segStart(0)])
        assert.deepStrictEqual(csvs(fd).length, 3)
        assert.strictEqual(fs.readFileSync(fp1, 'utf8').split('\n').length, segMs / ivMs)
    })

    it('SW10 既有之分段檔有空欄之列(舊版曾把欄數不足之列存下)者為不完整而重抓; 重抓仍得無效回應時既有之檔原樣保留', async function() {
        //W4: 確定無效之列視為不完整(reason 為 invalidRow); W14: 欄數不足之回應重試用盡為 invalidResponse, 不寫檔
        let fd = fdOf('sw10')
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw10')))
        let fp0 = path.join(fd, `${tagOf(0)}.csv`)
        let good = fs.readFileSync(fp0, 'utf8')
        let mtime = fs.statSync(fp0).mtime
        let ls = good.split('\n')
        ls[5] = ls[5].split(', ').slice(0, 7).concat(['', '', '', '']).join(', ') //7欄之列經舊版寫出之樣態
        let bad = ls.join('\n')
        fs.writeFileSync(fp0, bad, 'utf8')
        fs.utimesSync(fp0, mtime, mtime)
        let dry = await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw10', { useDryRun: true })))
        assert.deepStrictEqual(dry.items.map((v) => [v.tag, v.reason]), [[tagOf(2), 'latest'], [tagOf(0), 'invalidRow']])
        //重抓仍得欄數不足之列
        mode.body = JSON.stringify([rowOf(segStart(0)).slice(0, 7)])
        reqs = []
        let r = await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw10', { retryTimes: 1 })))
        assert.deepStrictEqual([reqs.length, r.failed.map((v) => [v.tag, v.kind, v.attempts])], [4, [[tagOf(2), 'invalidResponse', 2], [tagOf(0), 'invalidResponse', 2]]])
        assert.deepStrictEqual([fs.readFileSync(fp0, 'utf8'), fs.statSync(fp0).mtimeMs], [bad, mtime.getTime()], '既有之檔原樣保留')
        //恢復後補齊
        mode.body = null
        await quiet(() => saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', optOf('sw10')))
        assert.strictEqual(fs.readFileSync(fp0, 'utf8'), good)
    })

})
