import assert from 'assert'
import fs from 'fs'
import path from 'path'
import http from 'http'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WDwdataBinance from '../src/WDwdataBinance.mjs'
import { FUNDING_FOLDER } from '../src/saveFunding.mjs'
import { checkPathRoot } from '../src/checkPaths.mjs'


//規格: sgud/rule/rulebook.md W23(組成路徑之參數: 各入口同一判定, 先於任何連網、建夾、寫檔、啟動計時器)、W11(syncData之同步間隔)、W25(opt本身與已移除之opt.proxy)、W32(metrics之各入口同一判定; symbol組成網址之一段); README〈Breaking changes〉

let fdRoot = path.resolve('./test/_tmp/api-entrances')

//deep, 根資料夾置於多層之下: 即使判定失效, '..'類之值仍落在測試夾之內
let deep = path.join(fdRoot, 'a', 'b', 'c', 'data')

let wdd = WDwdataBinance()

let SEG = (k) => `invalid ${k}: must be a single file or folder name (no path separators, not '.' or '..', no control characters or <>:"|?*, no trailing dot or space, not a Windows reserved device name)`

//recent, 昨日(UTC), 使需下載之分段只有最近者
let recent = new Date(Date.now() - 86400000).toISOString().slice(0, 10)

//BAD_ALL, [值, 固定訊息之函數]: 規格W23所列之各類別
let BAD_ALL = [
    ...[undefined, null, '', 7, true, ['a'], {}].map((v) => [v, (k) => `invalid ${k}: must be a non-empty string`]),
    ...['a\0b', '..\0'].map((v) => [v, (k) => `invalid ${k}: must not contain a NUL character`]),
    ...[
        'a/b', 'a\\b', '/SECRET', 'x/', './x', //分隔字元
        '.', '..', //.與..
        '../x', '..\\..\\x', 'x/..', //..段
        'CON', 'nul', 'Com1', 'lpt9', 'AUX', 'PRN', 'COM0', 'CONIN$', 'COM¹', //保留裝置名
        'NUL.txt', 'con.a.b', 'CON .x', //保留裝置名含副檔名
        'D:', 'Z:x', 'c:foo', 'a:b', //冒號
        'a<b', 'a|b', 'a?b', 'a\tb', 'a\u0001b', //Windows不允許之字元與控制字元
        'BTC.', 'BTC ', '...', '.. ', //尾端點或空白
    ].map((v) => [v, SEG]),
    ...[' ', '\u3000', '\u00a0', '\ufeff'].map((v) => [v, (k) => `invalid ${k}: must be a non-blank string`]), //純空白
]

//LEGAL, 合格值之代表(含看似保留名而非者、含點者、非ASCII)
let LEGAL = ['BTC', '1000PEPE', 'BTC-USDT', 'a..b', '..a', '.hidden', 'a b', 'CONSOLE', 'COM10', 'x.con', '比特幣', 'fundingRate']

describe('api-entrances', function() {
    let server = null
    let reqs = 0 //全部請求
    let reqsMetrics = 0 //其中metrics之日檔
    let ep = () => `http://127.0.0.1:${server.address().port}/klines`
    let fsOrig = {}
    let writes = []

    //guardFs, 記錄寫入類之fs呼叫; 落點在測試夾之外者拒絕執行(判定失效時亦不寫到他處)
    let guardFs = () => {
        writes = []
        for (let k of ['mkdirSync', 'writeFileSync', 'renameSync', 'unlinkSync', 'utimesSync', 'rmdirSync', 'appendFileSync']) {
            fsOrig[k] = fs[k]
            fs[k] = (...a) => {
                let ps = k === 'renameSync' ? [a[0], a[1]] : [a[0]]
                for (let p of ps) {
                    let r = path.resolve(String(p)).toLowerCase()
                    writes.push(`${k} ${r}`)
                    if (!r.startsWith(`${fdRoot}${path.sep}`.toLowerCase())) {
                        throw new Error(`test guard: write outside the test folder (${k})`)
                    }
                }
                return fsOrig[k](...a)
            }
        }
    }
    let unguardFs = () => {
        for (let k of Object.keys(fsOrig)) {
            fs[k] = fsOrig[k]
        }
        fsOrig = {}
    }

    //spyTimers, 以記錄取代setInterval與clearInterval(不啟動真計時器)
    let spyTimers = () => {
        let si = globalThis.setInterval
        let ci = globalThis.clearInterval
        let delays = []
        globalThis.setInterval = (fn, ms) => {
            delays.push(ms)
            return 1
        }
        globalThis.clearInterval = () => {}
        return {
            delays,
            restore: () => {
                globalThis.setInterval = si
                globalThis.clearInterval = ci
            },
        }
    }

    //captureLog, 收集console.log; waitFor(text, n)等第n次出現首引數為text者(防懸置上限30秒)
    let captureLog = () => {
        let log = console.log
        let seen = []
        let waiters = []
        let count = (text) => seen.filter((a) => a[0] === text).length
        console.log = (...a) => {
            seen.push(a)
            for (let w of waiters) {
                if (count(w.text) >= w.n) {
                    w.resolve()
                }
            }
        }
        return {
            seen,
            waitFor: (text, n) => new Promise((resolve, reject) => {
                let guard = setTimeout(() => reject(new Error(`timeout waiting for ${text}`)), 30 * 1000)
                let done = () => {
                    clearTimeout(guard)
                    resolve()
                }
                if (count(text) >= n) {
                    done()
                    return
                }
                waiters.push({ text, n, resolve: done })
            }),
            restore: () => {
                console.log = log
            },
        }
    }

    //symOf, metrics之交易對(組成網址之一段): 案例所給者(含undefined), 未給為TESTUSDT
    let symOf = (a) => ('symbol' in a ? a.symbol : 'TESTUSDT')

    //ENTRIES, 各公開入口: segs為路徑之一段之參數, async者以reject回報(不得同步拋), 其餘同步throw; noFdData者不收fdData
    let ENTRIES = [
        {
            id: 'saveData(直接下載)',
            async: true,
            segs: ['name', 'type'],
            call: (a) => wdd.saveData(a.name, a.type, ep(), 'TESTUSDT', '4hr', { fdData: a.fdData, dayStart: recent, timeZone: 'UTC' }),
        },
        {
            id: 'saveData(合併)',
            async: true,
            segs: ['name', 'type'],
            call: (a) => wdd.saveData(a.name, a.type, ep(), 'TESTUSDT', '1day', { fdData: a.fdData, dayStart: recent, timeZone: 'Asia/Taipei' }),
        },
        {
            id: 'syncData',
            segs: ['name', 'type'],
            call: (a) => wdd.syncData(a.name, a.type, ep(), 'TESTUSDT', { fdData: a.fdData, dayStart: recent }),
        },
        {
            id: 'saveFunding',
            async: true,
            segs: ['name', 'type'],
            call: (a) => wdd.saveFunding(a.name, a.type, ep(), 'TESTUSDT', { fdData: a.fdData, dayStart: recent, timeRequestGap: 0, retryTimes: 0 }),
        },
        {
            id: 'syncFunding',
            segs: ['name', 'type'],
            call: (a) => wdd.syncFunding(a.name, a.type, ep(), 'TESTUSDT', { fdData: a.fdData, dayStart: recent }),
        },
        {
            id: 'readFunding',
            segs: ['name', 'type'],
            call: (a) => wdd.readFunding(a.fdData, a.name, a.type),
        },
        {
            id: 'readGaps',
            segs: ['name', 'type', 'folder'],
            call: (a) => wdd.readGaps(a.fdData, a.name, a.type, a.folder),
        },
        {
            id: 'saveMetrics',
            async: true,
            segs: ['name', 'type', 'symbol'],
            call: (a) => wdd.saveMetrics(a.name, a.type, ep(), symOf(a), { fdData: a.fdData, dayStart: recent, timeRequestGap: 0, retryTimes: 0 }),
        },
        {
            id: 'syncMetrics',
            segs: ['name', 'type', 'symbol'],
            call: (a) => wdd.syncMetrics(a.name, a.type, ep(), symOf(a), { fdData: a.fdData, dayStart: recent }),
        },
        {
            id: 'readMetrics',
            segs: ['name', 'type'],
            call: (a) => wdd.readMetrics(a.fdData, a.name, a.type),
        },
        {
            id: 'downloadMetrics',
            async: true,
            noFdData: true,
            segs: ['symbol'],
            call: (a) => wdd.downloadMetrics(ep(), symOf(a), `${recent}T00:00:00`, `${recent}T01:00:00`, { timeRequestGap: 0, retryTimes: 0 }),
        },
    ]

    //refused, 斷言該呼叫以固定訊息拒絕(async者reject且不同步拋, 其餘同步throw)
    let refused = async (en, args, msg, tag) => {
        let is = (e) => {
            assert.strictEqual(e.message, msg, tag)
            return true
        }
        if (en.async) {
            let p = null
            assert.doesNotThrow(() => {
                p = en.call(args)
            }, `${tag} 不得同步拋`)
            await assert.rejects(p, is, tag)
        }
        else {
            assert.throws(() => en.call(args), is, tag)
        }
    }

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
        server = http.createServer((req, res) => {
            reqs++
            if (req.url.includes('-metrics-')) {
                reqsMetrics++
                res.writeHead(404, { 'content-type': 'application/xml' }) //公開資料檔之日檔: 無檔
                res.end('<Error><Code>NoSuchKey</Code></Error>')
                return
            }
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end('[]')
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    })

    after(async function() {
        await new Promise((resolve) => server.close(resolve))
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    afterEach(function() {
        unguardFs()
    })

    it('N1 各入口 × 各路徑參數 × 各類不合格值: 固定訊息(不帶值)拒絕, 不連網、不建夾、不寫檔、未啟動計時器', async function() {
        //W23: name、type、readGaps之folder; 先於任何副作用
        let t = spyTimers()
        let log = captureLog()
        let n = 0
        reqs = 0
        guardFs()
        try {
            for (let en of ENTRIES) {
                for (let k of en.segs) {
                    for (let [i, [v, msg]] of BAD_ALL.entries()) {
                        let args = { name: 'BTC', type: 'price', folder: '4hr', fdData: deep, [k]: v }
                        await refused(en, args, msg(k), `${en.id} ${k} 第${i}案 ${JSON.stringify(v)}`)
                        n++
                    }
                }
            }
        }
        finally {
            unguardFs()
            log.restore()
            t.restore()
        }
        assert.strictEqual(n, 24 * BAD_ALL.length, '前提: 入口與參數之組合數')
        assert.deepStrictEqual([reqs, writes, t.delays, fs.existsSync(path.join(fdRoot, 'a'))], [0, [], [], false])
    })

    it('N2 各入口之根資料夾給了而無效(非字串、空字串、含NUL、讀取拋錯)即拒(K線、資金費率與metrics同一判定), 不連網、不建夾、不寫檔、未啟動計時器', async function() {
        //W23: opt.fdData(寫入目標)給了而無效即拒(輸入參數之檢測機制 §11); readFunding、readGaps與readMetrics之fdData為必要參數, undefined與null亦拒
        let t = spyTimers()
        let log = captureLog()
        let n = 0
        reqs = 0
        guardFs()
        try {
            let nul = `${deep}\0SECRET`
            for (let en of ENTRIES.filter((e) => !e.noFdData)) {
                let required = en.id === 'readFunding' || en.id === 'readGaps' || en.id === 'readMetrics'
                let key = required ? 'fdData' : 'opt.fdData'
                await refused(en, { name: 'BTC', type: 'price', folder: '4hr', fdData: nul }, `invalid ${key}: must not contain a NUL character`, en.id)
                let vs = ['', 0, 7, NaN, true, false, [], ['x'], [deep], {}, new String(deep), () => deep] //eslint-disable-line no-new-wrappers
                if (required) {
                    vs.push(undefined, null)
                }
                for (let [i, v] of vs.entries()) {
                    await refused(en, { name: 'BTC', type: 'price', folder: '4hr', fdData: v }, `invalid ${key}: must be a non-empty string`, `${en.id} 第${i}案`)
                    n++
                }
            }
            //讀取拋錯(存取器)之opt.fdData: 固定訊息, 不帶原錯誤之文字
            let bad = () => Object.defineProperty({ dayStart: recent, timeZone: 'UTC' }, 'fdData', {
                enumerable: true,
                get() {
                    throw new Error('SECRET-GETTER')
                },
            })
            let calls = [
                { id: 'saveData(直接下載)', async: true, call: () => wdd.saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', bad()) },
                { id: 'saveData(合併)', async: true, call: () => wdd.saveData('BTC', 'price', ep(), 'TESTUSDT', '1day', bad()) },
                { id: 'syncData', call: () => wdd.syncData('BTC', 'price', ep(), 'TESTUSDT', bad()) },
                { id: 'saveFunding', async: true, call: () => wdd.saveFunding('BTC', 'funding', ep(), 'TESTUSDT', bad()) },
                { id: 'syncFunding', call: () => wdd.syncFunding('BTC', 'funding', ep(), 'TESTUSDT', bad()) },
                { id: 'saveMetrics', async: true, call: () => wdd.saveMetrics('BTC', 'metrics', ep(), 'TESTUSDT', bad()) },
                { id: 'syncMetrics', call: () => wdd.syncMetrics('BTC', 'metrics', ep(), 'TESTUSDT', bad()) },
            ]
            for (let en of calls) {
                await refused(en, {}, 'invalid opt.fdData: must be a non-empty string', `${en.id} 讀取拋錯`)
            }
        }
        finally {
            unguardFs()
            log.restore()
            t.restore()
        }
        assert.strictEqual(n, 10 * 12 + 3 * 2, '前提: 入口與無效值之組合數')
        assert.deepStrictEqual([reqs, writes, t.delays, fs.existsSync(path.join(fdRoot, 'a'))], [0, [], [], false])
    })

    it('N2d 各入口之根資料夾含Windows上其他程式無法開啟或刪除之名稱(任一段為不帶副檔名之保留裝置名, 或以點、空白結尾)即拒(僅Windows), 固定訊息, 不連網、不建夾、不寫檔、未啟動計時器', async function() {
        //W23: 根資料夾之判定 chkPath 帶 winName; 修前先送出請求, 或到建夾時才失敗
        if (process.platform !== 'win32') {
            this.skip()
        }
        let t = spyTimers()
        let log = captureLog()
        let n = 0
        reqs = 0
        guardFs()
        try {
            for (let en of ENTRIES.filter((e) => !e.noFdData)) {
                let required = en.id === 'readFunding' || en.id === 'readGaps' || en.id === 'readMetrics'
                let key = required ? 'fdData' : 'opt.fdData'
                for (let [i, v] of [`${deep}/nul`, `${deep}/con/x`, `${deep}/a.`, `${deep}/a /x`].entries()) {
                    await refused(en, { name: 'BTC', type: 'price', folder: '4hr', fdData: v }, `invalid ${key}: must not contain a name that is reserved on Windows or ends with a dot or space`, `${en.id} 第${i}案`)
                    n++
                }
            }
        }
        finally {
            unguardFs()
            log.restore()
            t.restore()
        }
        assert.strictEqual(n, 10 * 4, '前提: 入口與名稱之組合數')
        assert.deepStrictEqual([reqs, writes, t.delays], [0, [], []])
    })

    it('N2c 各入口之根資料夾為純空白字串(含全形空白、不換行空白、U+FEFF)即拒(經 path.resolve 會成為名稱為空白之資料夾), 固定訊息, 不連網、不建夾、不寫檔、未啟動計時器', async function() {
        //W23(BN10): 根資料夾之判定 chkPath 帶 nonBlank; 訊息 'invalid <名稱>: must be a non-blank string'(不回顯值)
        let t = spyTimers()
        let log = captureLog()
        let n = 0
        reqs = 0
        guardFs()
        try {
            for (let en of ENTRIES.filter((e) => !e.noFdData)) {
                let required = en.id === 'readFunding' || en.id === 'readGaps' || en.id === 'readMetrics'
                let key = required ? 'fdData' : 'opt.fdData'
                for (let [i, v] of [' ', '   ', '\t', ' \n ', '\u3000', '\u00a0', '\ufeff'].entries()) {
                    await refused(en, { name: 'BTC', type: 'price', folder: '4hr', fdData: v }, `invalid ${key}: must be a non-blank string`, `${en.id} 第${i}案`)
                    n++
                }
            }
        }
        finally {
            unguardFs()
            log.restore()
            t.restore()
        }
        assert.strictEqual(n, 10 * 7, '前提: 入口與純空白值之組合數')
        assert.deepStrictEqual([reqs, writes, t.delays], [0, [], []])
        //含空白但非純空白者為合格之路徑(不誤拒)
        for (let v of [' a', './data', 'my data', 'D:/x y']) {
            assert.doesNotThrow(() => checkPathRoot(v, 'opt.fdData'), v)
        }
    })

    it('N2b opt.fdData為undefined與null(含未列此鍵)視為未給, K線寫到<工作目錄>/data', async function() {
        //W23: undefined與null視為未給(輸入參數之檢測機制 K3); 工作目錄暫移至測試夾, 免寫到版控內之位置
        let t = spyTimers()
        let log = captureLog()
        let cwd = process.cwd()
        let here = path.join(fdRoot, 'cwd')
        fs.mkdirSync(here, { recursive: true })
        let opts = { absent: {}, undef: { fdData: undefined }, nul: { fdData: null } }
        reqs = 0
        try {
            process.chdir(here)
            for (let [id, o] of Object.entries(opts)) {
                await wdd.saveData(`a${id}`, 'price', ep(), 'TESTUSDT', '4hr', { dayStart: recent, timeZone: 'UTC', useDryRun: true, ...o })
                assert.strictEqual(fs.statSync(path.join(here, 'data', `a${id}`, 'price', '4hr')).isDirectory(), true, `saveData ${id}`)
                await wdd.saveData(`b${id}`, 'price', ep(), 'TESTUSDT', '1day', { dayStart: recent, timeZone: 'Asia/Taipei', useDryRun: true, ...o })
                assert.strictEqual(fs.statSync(path.join(here, 'data', `b${id}`, 'price', '8hr_tz+0800_d' + recent.replace(/-/g, ''))).isDirectory(), true, `saveData(合併) ${id}`)
                let p = wdd.syncData(`c${id}`, 'price', ep(), 'TESTUSDT', { dayStart: recent, timeZone: 'UTC', interval: '4hr', useShowLog: true, ...o })
                p.run()
                p.stop()
                await log.waitFor('syncData finish', t.delays.length)
                assert.strictEqual(fs.statSync(path.join(here, 'data', `c${id}`, 'price', '4hr')).isDirectory(), true, `syncData ${id}`)
            }
        }
        finally {
            process.chdir(cwd)
            log.restore()
            t.restore()
        }
        assert.ok(reqs > 0, '前提: syncData有實際請求')
    })

    it('N3 合格值於各入口照常執行, 落點為<fdData>/<name>/<type>/之下', async function() {
        //W23: 合法值行為不變
        let t = spyTimers()
        let log = captureLog()
        let fdData = path.join(fdRoot, 'legal')
        reqs = 0
        reqsMetrics = 0
        try {
            for (let [i, v] of LEGAL.entries()) {
                for (let k of ['name', 'type']) {
                    let a = { name: `n${i}`, type: `t${i}`, folder: '4hr', fdData, [k]: v }
                    await wdd.saveData(a.name, a.type, ep(), 'TESTUSDT', '4hr', { fdData, dayStart: recent, timeZone: 'UTC', useDryRun: true })
                    assert.strictEqual(fs.statSync(path.join(fdData, a.name, a.type, '4hr')).isDirectory(), true, `saveData ${k} ${v}`)
                    let r = await wdd.saveFunding(a.name, a.type, ep(), 'TESTUSDT', { fdData, dayStart: recent, timeRequestGap: 0 })
                    assert.deepStrictEqual([r.complete, r.fd], [true, path.join(fdData, a.name, a.type, FUNDING_FOLDER)], `saveFunding ${k} ${v}`)
                    wdd.syncData(a.name, a.type, ep(), 'TESTUSDT', { fdData, dayStart: recent })
                    wdd.syncFunding(a.name, a.type, ep(), 'TESTUSDT', { fdData, dayStart: recent })
                    assert.deepStrictEqual(wdd.readFunding(fdData, a.name, a.type), [], `readFunding ${k} ${v}`)
                    assert.deepStrictEqual(wdd.readGaps(fdData, a.name, a.type, a.folder), [], `readGaps ${k} ${v}`)
                    let rm = await wdd.saveMetrics(a.name, a.type, ep(), 'TESTUSDT', { fdData, dayStart: recent, timeZone: 'UTC', timeRequestGap: 0 })
                    assert.deepStrictEqual([rm.complete, rm.fd, rm.missingDays], [true, path.join(fdData, a.name, a.type, 'metrics'), [recent]], `saveMetrics ${k} ${v}`)
                    wdd.syncMetrics(a.name, a.type, ep(), 'TESTUSDT', { fdData, dayStart: recent })
                    assert.deepStrictEqual(wdd.readMetrics(fdData, a.name, a.type), [], `readMetrics ${k} ${v}`)
                }
                assert.deepStrictEqual(wdd.readGaps(fdData, 'BTC', 'price', v), [], `readGaps folder ${v}`)
                //合格之交易對(組成網址之一段): 照常請求(本機無檔)
                assert.deepStrictEqual(await wdd.downloadMetrics(ep(), v, `${recent}T00:00:00`, `${recent}T01:00:00`, { timeZone: 'UTC', timeRequestGap: 0 }), [], `downloadMetrics symbol ${v}`)
            }
            for (let v of ['1day_tz+0800_d20200101_from8hr', '8hr_tz-0500_d20200101']) {
                assert.deepStrictEqual(wdd.readGaps(fdData, 'BTC', 'price', v), [], v)
            }
        }
        finally {
            log.restore()
            t.restore()
        }
        assert.strictEqual(reqs, LEGAL.length * 5, '乾跑不連網; 每次saveFunding、saveMetrics(1日)、downloadMetrics(1日)各一次請求')
        assert.strictEqual(reqsMetrics, LEGAL.length * 3, '其中metrics之日檔')
    })

    it('N4 K線之opt.fdData: saveData只讀一次, 檢查之值即建夾與合併所用之值', async function() {
        //W23: 檢查與使用同一值
        let log = captureLog()
        try {
            for (let [iv, timeZone, folders] of [['4hr', 'UTC', 1], ['1day', 'Asia/Taipei', 2]]) {
                let first = path.join(fdRoot, `once-${iv}`)
                let later = path.join(fdRoot, `once-${iv}-later`)
                let n = 0
                let opt = { dayStart: recent, timeZone }
                Object.defineProperty(opt, 'fdData', {
                    enumerable: true,
                    get() {
                        n++
                        return n === 1 ? first : later
                    },
                })
                await wdd.saveData('BTC', 'price', ep(), 'TESTUSDT', iv, opt)
                assert.strictEqual(n, 1, `${iv} 讀取次數`)
                assert.strictEqual(fs.readdirSync(path.join(first, 'BTC', 'price')).length, folders, `${iv} 資料夾數`)
                assert.strictEqual(fs.existsSync(later), false, `${iv} 未使用其後之值`)
            }
        }
        finally {
            log.restore()
        }
    })

    it('N5 syncData、syncFunding與syncMetrics之同步間隔同一判定: 十進位整數1~2147483647(含數字字串)用之; 超出、非十進位整數之寫法與其他無效值用60000', async function() {
        //W11: 超過計時器上限者setInterval會改以1毫秒觸發; 數字字串指十進位(輸入參數之檢測機制 K4、§3.1); 各入口一致
        let t = spyTimers()
        let log = captureLog()
        let cases = [
            [undefined, 60000], [null, 60000], [2147483648, 60000], [3000000000, 60000], ['3000000000', 60000], [1e21, 60000], [Infinity, 60000], ['0x80000000', 60000],
            [0, 60000], [-1, 60000], ['abc', 60000], [1.5, 60000], ['1.5', 60000],
            ['0x10', 60000], [' 0X10 ', 60000], ['0b11', 60000], ['0o17', 60000], ['0x7FFFFFFF', 60000], //非十進位
            ['1000.0000000000000001', 60000], ['0.9999999999999999999', 60000], ['2147483647.0000000001', 60000], ['2147483646.9999999999', 60000], //轉換後遺失精度(原值非整數)
            [2147483647, 2147483647], ['2147483647', 2147483647], [1, 1], [5000, 5000], ['5000', 5000], [' 600000 ', 600000], ['+7', 7], ['000012', 12], ['1E+3', 1000], ['1000.0', 1000], ['.5e1', 5], //十進位
        ]
        let entries = [
            ['syncData', (v) => wdd.syncData('S', 'price', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'sync'), dayStart: recent, timeZone: 'UTC', interval: '1day', useShowLog: true, timeSyncInterval: v })],
            ['syncFunding', (v) => wdd.syncFunding('S', 'funding', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'sync'), dayStart: recent, timeRequestGap: 0, useShowLog: true, timeSyncInterval: v })],
            ['syncMetrics', (v) => wdd.syncMetrics('S', 'metrics', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'sync'), dayStart: recent, timeZone: 'UTC', timeRequestGap: 0, useShowLog: true, timeSyncInterval: v })],
        ]
        try {
            for (let [id, make] of entries) {
                t.delays.length = 0
                for (let [v] of cases) {
                    let p = make(v)
                    p.run()
                    p.stop()
                    await log.waitFor(`${id} finish`, t.delays.length) //該輪結束才做下一案
                }
                assert.deepStrictEqual(t.delays, cases.map(([, d]) => d), id)
            }
        }
        finally {
            log.restore()
            t.restore()
        }
    })

    it('N6 syncData之同步間隔無效且opt.debug時警告一次(固定訊息, 出口funLog或console.warn); 其餘不警告', function() {
        //W11: opt.debug警告
        let msg = '[w-dwdata-binance syncData] invalid opt.timeSyncInterval: must be an integer from 1 to 2147483647, using default 60000'
        let warn = console.warn
        let warns = []
        console.warn = (m) => warns.push(m)
        try {
            let logs = []
            let funLog = (m, o) => logs.push([m, o])
            let make = (opt) => {
                getOptReader.resetWarned()
                logs.length = 0
                warns.length = 0
                wdd.syncData('S', 'price', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'warn'), ...opt })
                return [logs.map((v) => v[0]), [...warns]]
            }
            assert.deepStrictEqual(make({ timeSyncInterval: 3000000000 }), [[], []])
            assert.deepStrictEqual(make({ timeSyncInterval: 3000000000, debug: 'true', funLog }), [[], []])
            assert.deepStrictEqual(make({ timeSyncInterval: 3000000000, debug: true }), [[], [msg]])
            assert.deepStrictEqual(make({ timeSyncInterval: 3000000000, debug: true, funLog }), [[msg], []])
            assert.deepStrictEqual(logs[0][1], { fn: 'w-dwdata-binance syncData', reason: 'invalid', key: 'timeSyncInterval' })
            assert.deepStrictEqual(make({ timeSyncInterval: 'SECRET', debug: true, funLog }), [[msg], []])
            for (let v of ['0x10', '0b11', '1000.0000000000000001']) {
                assert.deepStrictEqual(make({ timeSyncInterval: v, debug: true, funLog }), [[msg], []], v)
                assert.deepStrictEqual(make({ timeSyncInterval: v, funLog }), [[], []], `debug未開 ${v}`)
            }
            assert.deepStrictEqual(make({ timeSyncInterval: ' 600000 ', debug: true, funLog }), [[], []])
            assert.deepStrictEqual(make({ timeSyncInterval: 2147483647, debug: true, funLog }), [[], []])
            assert.deepStrictEqual(make({ debug: true, funLog }), [[], []])
        }
        finally {
            console.warn = warn
        }
    })

    //OPT_ENTRIES, 收opt之各公開入口; net者會送出請求(收opt.proxy之檢查)
    let OPT_ENTRIES = [
        { id: 'downloadData', async: true, net: true, call: (a) => wdd.downloadData(ep(), 'TESTUSDT', `${recent}T00:00:00`, `${recent}T01:00:00`, '1h', a.opt) },
        { id: 'saveData(直接下載)', async: true, net: true, call: (a) => wdd.saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', a.opt) },
        { id: 'saveData(合併)', async: true, net: true, call: (a) => wdd.saveData('BTC', 'price', ep(), 'TESTUSDT', '1day', a.opt) },
        { id: 'syncData', net: true, call: (a) => wdd.syncData('BTC', 'price', ep(), 'TESTUSDT', a.opt) },
        { id: 'downloadFunding', async: true, net: true, call: (a) => wdd.downloadFunding(ep(), 'TESTUSDT', `${recent}T00:00:00`, `${recent}T01:00:00`, a.opt) },
        { id: 'saveFunding', async: true, net: true, call: (a) => wdd.saveFunding('BTC', 'funding', ep(), 'TESTUSDT', a.opt) },
        { id: 'syncFunding', net: true, call: (a) => wdd.syncFunding('BTC', 'funding', ep(), 'TESTUSDT', a.opt) },
        { id: 'getIntervalPlan', call: (a) => wdd.getIntervalPlan('4hr', a.opt) },
        { id: 'readFunding', call: (a) => wdd.readFunding(deep, 'BTC', 'funding', a.opt) },
        { id: 'aggregateFunding', call: (a) => wdd.aggregateFunding([], '4hr', a.opt) },
        { id: 'downloadMetrics', async: true, net: true, call: (a) => wdd.downloadMetrics(ep(), 'TESTUSDT', `${recent}T00:00:00`, `${recent}T01:00:00`, a.opt) },
        { id: 'saveMetrics', async: true, net: true, call: (a) => wdd.saveMetrics('BTC', 'metrics', ep(), 'TESTUSDT', a.opt) },
        { id: 'syncMetrics', net: true, call: (a) => wdd.syncMetrics('BTC', 'metrics', ep(), 'TESTUSDT', a.opt) },
        { id: 'readMetrics', call: (a) => wdd.readMetrics(deep, 'BTC', 'metrics', a.opt) },
        { id: 'aggregateMetrics', call: (a) => wdd.aggregateMetrics([], '4hr', a.opt) },
    ]

    //revoked, 已撤銷之Proxy(讀取即拋)
    let revoked = () => {
        let r = Proxy.revocable({}, {})
        r.revoke()
        return r.proxy
    }

    //quiet, 於寫入守門、假計時器與console收集下執行f; 回傳{ writes, delays }
    let quiet = async (f) => {
        let t = spyTimers()
        let log = captureLog()
        reqs = 0
        guardFs()
        try {
            await f(log, t)
        }
        finally {
            unguardFs()
            log.restore()
            t.restore()
        }
        return { writes, delays: t.delays }
    }

    it('N7 各入口之opt本身給了而非一般物件(undefined與null除外)即拒, 固定訊息, 不連網、不建夾、不寫檔、未啟動計時器', async function() {
        //W25: opt本身(輸入參數之檢測機制 V4); K線與資金費率同一判定
        let bad = ['opt', '', 0, 7, NaN, true, false, [], [{ timeZone: 'UTC' }], () => ({}), Symbol('s'), 10n, new Map(), new (class Cfg {})(), new Date(0), Object.create({ timeZone: 'UTC' }), revoked()]
        let n = 0
        let r = await quiet(async () => {
            for (let en of OPT_ENTRIES) {
                for (let i = 0; i < bad.length; i++) {
                    await refused(en, { opt: bad[i] }, 'invalid opt: must be a readable object', `${en.id} 第${i}案`)
                    n++
                }
            }
        })
        assert.strictEqual(n, 15 * 17, '前提: 入口與無效值之組合數')
        assert.deepStrictEqual([reqs, r.writes, r.delays], [0, [], []])
    })

    it('N8 會送出請求之各入口給了opt.proxy(任何值, 含讀取拋錯)即拒, 固定訊息(不帶值), 不連網、不建夾、不寫檔、未啟動計時器', async function() {
        //W25: opt.proxy已移除(代理改由執行環境); 給了即拒, 先於任何副作用
        let msg = 'invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY'
        let vs = [{ protocol: 'http', host: '127.0.0.1', port: 9 }, 'http://user:SECRET@127.0.0.1:9', '', 0, false, true, NaN, {}, [], () => null]
        let base = () => ({ fdData: path.join(fdRoot, 'proxy-refused'), dayStart: recent, timeZone: 'UTC' })
        let n = 0
        let r = await quiet(async () => {
            for (let en of OPT_ENTRIES.filter((e) => e.net)) {
                for (let [i, v] of vs.entries()) {
                    await refused(en, { opt: { ...base(), proxy: v } }, msg, `${en.id} 第${i}案`)
                    n++
                }
                let getter = Object.defineProperty(base(), 'proxy', {
                    enumerable: true,
                    get() {
                        throw new Error('SECRET-GETTER')
                    },
                })
                await refused(en, { opt: getter }, msg, `${en.id} 讀取拋錯`)
                //與其他無效之opt並存時, 仍先拒絕proxy(先於讀取資料口徑與寫入目標之選項)
                await refused(en, { opt: { proxy: 'x', fdData: 7, timeZone: 'No/Zone' } }, msg, `${en.id} 併其他無效值`)
            }
        })
        assert.strictEqual(n, 10 * 10, '前提: 入口與proxy值之組合數')
        assert.deepStrictEqual([reqs, r.writes, r.delays, fs.existsSync(path.join(fdRoot, 'proxy-refused'))], [0, [], [], false])
    })

    it('N9 opt.proxy為undefined、null或未給, 與opt為undefined、null者照常執行', async function() {
        //W25: undefined與null視為未給; 合法呼叫之行為不變
        let given = { absent: {}, undef: { proxy: undefined }, nul: { proxy: null } }
        let t = spyTimers()
        let log = captureLog()
        let cwd = process.cwd()
        let here = path.join(fdRoot, 'opt-cwd')
        fs.mkdirSync(here, { recursive: true })
        reqs = 0
        try {
            process.chdir(here) //opt未給者寫到<工作目錄>/data
            let round = 0
            for (let [id, o] of Object.entries(given)) {
                round++
                let fdData = path.join(fdRoot, `proxy-${id}`)
                let k = { fdData, dayStart: recent, timeZone: 'UTC', ...o }
                let f = { fdData, dayStart: recent, timeZone: 'UTC', timeRequestGap: 0, ...o }
                let n = reqs
                assert.strictEqual(await wdd.downloadData(ep(), 'TESTUSDT', `${recent}T00:00:00`, `${recent}T01:00:00`, '1h', { ...o }), undefined, id)
                let rk = await wdd.saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', { ...k })
                assert.deepStrictEqual([rk.items.length, fs.statSync(path.join(fdData, 'BTC', 'price', '4hr')).isDirectory()], [1, true], id)
                assert.deepStrictEqual(await wdd.downloadFunding(ep(), 'TESTUSDT', `${recent}T00:00:00`, `${recent}T01:00:00`, { ...f }), [], id)
                assert.strictEqual((await wdd.saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { ...f })).complete, true, id)
                assert.strictEqual(reqs - n, 4, `${id} 請求數`)
                let p = wdd.syncData('S', 'price', ep(), 'TESTUSDT', { ...k, useShowLog: true, interval: '4hr' })
                p.run()
                p.stop()
                await log.waitFor('syncData finish', round)
                let q = wdd.syncFunding('S', 'funding', ep(), 'TESTUSDT', { ...f, useShowLog: true })
                q.run()
                q.stop()
                await log.waitFor('syncFunding finish', round)
                assert.strictEqual(fs.statSync(path.join(fdData, 'S', 'price', '4hr')).isDirectory(), true, `syncData ${id}`)
                assert.strictEqual(reqs - n, 6, `${id} 同步任務各一次請求`)
                //metrics(本機無檔: 各請求之日皆404)
                let m = { fdData, dayStart: recent, timeZone: 'UTC', timeRequestGap: 0, ...o }
                assert.deepStrictEqual(await wdd.downloadMetrics(ep(), 'TESTUSDT', `${recent}T00:00:00`, `${recent}T01:00:00`, { ...m }), [], id)
                assert.deepStrictEqual((await wdd.saveMetrics('BTC', 'metrics', ep(), 'TESTUSDT', { ...m })).missingDays, [recent], id)
                let w = wdd.syncMetrics('S', 'metrics', ep(), 'TESTUSDT', { ...m, useShowLog: true })
                w.run()
                w.stop()
                await log.waitFor('syncMetrics finish', round)
                assert.strictEqual(reqs - n, 9, `${id} metrics各一次請求`)
            }
            //opt本身為undefined與null
            for (let opt of [undefined, null]) {
                assert.strictEqual(await wdd.downloadData(ep(), 'TESTUSDT', `${recent}T00:00:00`, `${recent}T01:00:00`, '1h', opt), undefined)
                assert.deepStrictEqual(wdd.getIntervalPlan('1day', opt), wdd.getIntervalPlan('1day', {}))
                assert.deepStrictEqual(wdd.aggregateFunding([], '1day', opt), [])
                assert.deepStrictEqual(wdd.readFunding(path.join(here, 'data'), 'BTC', 'funding', opt), [])
                assert.deepStrictEqual(await wdd.downloadFunding(ep(), 'TESTUSDT', `${recent}T00:00:00`, `${recent}T01:00:00`, opt), [])
                assert.deepStrictEqual(wdd.aggregateMetrics([], '1day', opt), [])
                assert.deepStrictEqual(wdd.readMetrics(path.join(here, 'data'), 'BTC', 'metrics', opt), [])
                assert.deepStrictEqual(await wdd.downloadMetrics(ep(), 'TESTUSDT', `${recent}T00:00:00`, `${recent}T01:00:00`, opt), [])
            }
        }
        finally {
            process.chdir(cwd)
            log.restore()
            t.restore()
        }
    })

    it('N10 主入口之檔名與工廠名為 WDwdataBinance(Binance), 舊拼寫(少一個 n)之檔不存在、不另掛舊名', function() {
        //規格: README〈Breaking changes〉(主入口更名, 不留舊名之相容層); 規則帳本 W39
        assert.strictEqual(typeof WDwdataBinance, 'function')
        assert.strictEqual(WDwdataBinance.name, 'WDwdataBinance')
        assert.strictEqual(fs.existsSync(path.resolve('./src/WDwdataBinance.mjs')), true)
        assert.strictEqual(fs.existsSync(path.resolve(`./src/WDwdataBina${'ce'}.mjs`)), false, '舊拼寫之檔不存在')
        //函數集合不變(更名不增減函數)
        assert.deepStrictEqual(Object.keys(WDwdataBinance()).sort(), ['aggregateFunding', 'aggregateMetrics', 'downloadData', 'downloadFunding', 'downloadMetrics', 'getIntervalPlan', 'readFunding', 'readGaps', 'readMetrics', 'saveData', 'saveFunding', 'saveMetrics', 'syncData', 'syncFunding', 'syncMetrics'])
        //打包設定之入口檔名同為新名(toolg/gDistRollup.mjs 之 fns)
        let rollup = fs.readFileSync(path.resolve('./toolg/gDistRollup.mjs'), 'utf8')
        assert.ok(rollup.includes(`fns: 'WDwdataBinance.mjs'`), 'gDistRollup 之 fns')
        assert.ok(!rollup.includes(`WDwdataBina${'ce'}`))
    })

    it('N11 syncData、syncFunding與syncMetrics: run 重複呼叫不重複建立計時器, stop 後計時器全數清除, stop 後可再 run', async function() {
        //W11: 修前 run 每呼叫一次即建立一個計時器, 重複呼叫令前一個計時器失去引用而 stop 停不掉
        let si = globalThis.setInterval
        let ci = globalThis.clearInterval
        let created = []
        let cleared = []
        globalThis.setInterval = () => {
            created.push(created.length + 1)
            return created.length
        }
        globalThis.clearInterval = (id) => {
            cleared.push(id)
        }
        let entries = [
            ['syncData', () => wdd.syncData('S', 'price', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'sync11'), dayStart: recent, timeZone: 'UTC', interval: '1day', useShowLog: true })],
            ['syncFunding', () => wdd.syncFunding('S', 'funding', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'sync11'), dayStart: recent, timeRequestGap: 0, useShowLog: true })],
            ['syncMetrics', () => wdd.syncMetrics('S', 'metrics', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'sync11'), dayStart: recent, timeZone: 'UTC', timeRequestGap: 0, useShowLog: true })],
        ]
        let log = captureLog()
        try {
            for (let [id, make] of entries) {
                created.length = 0
                cleared.length = 0
                let p = make()
                p.run()
                p.run()
                p.stop()
                assert.strictEqual(created.length, 1, `${id} 重複 run 只建立一個計時器`)
                assert.deepStrictEqual(cleared, [1], `${id} stop 清除全部計時器`)
                await log.waitFor(`${id} finish`, 1) //第一輪結束(重入旗標已放開)才再 run
                //stop 後可再 run
                p.run()
                p.stop()
                assert.strictEqual(created.length, 2, `${id} stop 後再 run 建立新計時器`)
                assert.deepStrictEqual(cleared, [1, 2], `${id} 第二次 stop 清除之`)
                //未 run 即 stop 不拋
                make().stop()
                await log.waitFor(`${id} finish`, 2)
            }
        }
        finally {
            log.restore()
            globalThis.setInterval = si
            globalThis.clearInterval = ci
        }
    })

})
