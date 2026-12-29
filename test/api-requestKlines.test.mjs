import assert from 'assert'
import http from 'http'
import timers from '../src/timers.mjs'
import { getFetchOpts, classifyResult, requestKlines } from '../src/requestKlines.mjs'
import { install, uninstall } from './tools/fakeClock.mjs'
import downloadData, { downloadDataDetail } from '../src/downloadData.mjs'


//規格: sgud/rule/rulebook.md W13(重試、間隔、Retry-After與上限、逾時、418與超限時停止)、W14(請求結果之分類)

//script, 假交易所依序回應之腳本; 每個元素 { status, body, headers, hang, destroy }, 用完後回 200 []
let script = []
let reqs = [] //收到請求之路徑與查詢字串
let hung = [] //未回應之請求(逾時之案), 於 afterEach 結束
let waits = [] //重試前之等待(注入之計時器只記錄毫秒數而不真的等待)
let sleepReal = timers.sleep
let server = null
let port = 0
let ep = () => `http://127.0.0.1:${port}/api/v3/klines`

//fo, 預設之選項
let fo = () => getFetchOpts({})

let params = { symbol: 'TESTUSDT', startTime: 1, endTime: 2, interval: '4h', limit: 1000 }


describe('api-requestKlines', function() {

    before(async function() {
        timers.sleep = async (ms) => {
            waits.push(ms)
        }
        server = http.createServer((req, res) => {
            reqs.push(req.url)
            let s = script.length > 0 ? script.shift() : { status: 200, body: [] }
            if (s.hang) {
                hung.push(res)
                return
            }
            if (s.destroy) {
                req.socket.destroy()
                return
            }
            let body = typeof s.body === 'string' ? s.body : JSON.stringify(s.body)
            res.writeHead(s.status, { 'Content-Type': typeof s.body === 'string' ? 'text/html' : 'application/json', ...(s.headers || {}) })
            res.end(body)
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
        port = server.address().port
    })

    beforeEach(function() {
        script = []
        reqs = []
        waits = []
    })

    afterEach(function() {
        for (let res of hung) {
            res.destroy()
        }
        hung = []
    })

    after(async function() {
        timers.sleep = sleepReal
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
    })

    it('K1 請求成功時只送1次、不等待(不多送請求)', async function() {
        //W13: 請求成功時不多送請求、不多等待
        script = [{ status: 200, body: [[1, '1', '2', '0', '1', '3', 2, '4', 5, '6', '7', '0']] }]
        let ctx = {}
        let r = await requestKlines(ep(), params, fo(), ctx)
        assert.strictEqual(reqs.length, 1)
        assert.deepStrictEqual(waits, [])
        assert.strictEqual(r.kind, 'ok')
        assert.strictEqual(r.attempts, 1)
        assert.strictEqual(r.data.length, 1)
        //W14: 2xx陣列(含空陣列)即確認可達
        assert.strictEqual(ctx.reachable, true)
        assert.strictEqual(ctx.halted, undefined)
    })

    it('K2 5xx 重試3次, 間隔1、3、9秒(注入之計時器), 其後成功即停', async function() {
        //W13: 第i次重試前等timeRetry*3^(i-1)
        script = [{ status: 500, body: 'e1' }, { status: 502, body: 'e2' }, { status: 503, body: 'e3' }, { status: 200, body: [] }]
        let r = await requestKlines(ep(), params, fo(), {})
        assert.strictEqual(reqs.length, 4)
        assert.deepStrictEqual(waits, [1000, 3000, 9000])
        assert.strictEqual(r.kind, 'ok')
        assert.strictEqual(r.attempts, 4)
    })

    it('K3 重試用盡仍失敗: 共1+retryTimes次, 回傳最後一次之狀態; retryTimes、timeRetry、timeRetryMax可調', async function() {
        //W13
        script = [{ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, { status: 504, body: { code: -1001, msg: 'x' } }]
        let ctx = {}
        let r = await requestKlines(ep(), params, fo(), ctx)
        assert.strictEqual(reqs.length, 4)
        assert.deepStrictEqual([r.kind, r.httpStatus, r.code, r.attempts], ['httpError', 504, -1001, 4])
        assert.strictEqual(ctx.reachable, undefined)
        assert.strictEqual(ctx.halted, undefined)
        //retryTimes 0: 不重試
        script = [{ status: 500, body: 'a' }]
        reqs = []
        waits = []
        r = await requestKlines(ep(), params, getFetchOpts({ retryTimes: 0 }), {})
        assert.deepStrictEqual([reqs.length, waits, r.attempts], [1, [], 1])
        //timeRetry 500 與 retryTimes 4: 0.5、1.5、4.5、13.5 秒
        script = [{ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, { status: 500, body: 'd' }, { status: 500, body: 'e' }]
        waits = []
        await requestKlines(ep(), params, getFetchOpts({ retryTimes: 4, timeRetry: 500 }), {})
        assert.deepStrictEqual(waits, [500, 1500, 4500, 13500])
        //每次等待不超過 timeRetryMax
        script = [{ status: 500, body: 'a' }, { status: 500, body: 'b' }, { status: 500, body: 'c' }, { status: 500, body: 'd' }]
        waits = []
        await requestKlines(ep(), params, getFetchOpts({ timeRetry: 30000 }), {})
        assert.deepStrictEqual(waits, [30000, 60000, 60000])
    })

    it('K4 429 有 Retry-After 且不超過上限時依之; 超過上限即停止本次執行(halted)且不再重試; 用盡重試亦停止', async function() {
        //W13: Retry-After ≤ timeRetryMax 時依之, 超過或用盡 ⇒ 本次執行停止送出後續請求
        script = [{ status: 429, body: { code: -1003 }, headers: { 'Retry-After': '7' } }, { status: 200, body: [] }]
        let ctx = {}
        let r = await requestKlines(ep(), params, fo(), ctx)
        assert.deepStrictEqual(waits, [7000])
        assert.strictEqual(r.kind, 'ok')
        assert.strictEqual(ctx.halted, undefined)
        //超過上限
        script = [{ status: 429, body: { code: -1003 }, headers: { 'Retry-After': '61' } }]
        reqs = []
        waits = []
        ctx = {}
        r = await requestKlines(ep(), params, fo(), ctx)
        assert.deepStrictEqual([reqs.length, waits, r.kind, r.attempts, ctx.halted, ctx.haltKind], [1, [], 'rateLimited', 1, true, 'rateLimited'])
        //等於上限者依之
        script = [{ status: 429, body: {}, headers: { 'Retry-After': '60' } }, { status: 200, body: [] }]
        waits = []
        ctx = {}
        await requestKlines(ep(), params, fo(), ctx)
        assert.deepStrictEqual([waits, ctx.halted], [[60000], undefined])
        //無 Retry-After 者依退避; 用盡重試後停止
        script = [{ status: 429, body: {} }, { status: 429, body: {} }, { status: 429, body: {} }, { status: 429, body: {} }]
        reqs = []
        waits = []
        ctx = {}
        r = await requestKlines(ep(), params, fo(), ctx)
        assert.deepStrictEqual([reqs.length, waits, r.kind, ctx.halted, ctx.haltKind], [4, [1000, 3000, 9000], 'rateLimited', true, 'rateLimited'])
    })

    it('K5 418(IP封鎖)不重試並停止本次執行', async function() {
        //W13: 418 ⇒ 停止送出後續請求(續送會延長封鎖)
        script = [{ status: 418, body: { code: -1003 }, headers: { 'Retry-After': '1' } }]
        let ctx = {}
        let r = await requestKlines(ep(), params, fo(), ctx)
        assert.deepStrictEqual([reqs.length, waits, r.kind, r.httpStatus, r.code, ctx.halted, ctx.haltKind], [1, [], 'banned', 418, -1003, true, 'banned'])
    })

    it('K6 403、HTTP 200 而回應非陣列、連線中斷皆重試; 400 與 404 不重試', async function() {
        //W13 重試之情形; W14 分類
        script = [{ status: 403, body: '<html>waf</html>' }, { status: 200, body: '<html>challenge</html>' }, { destroy: true }, { status: 200, body: [] }]
        let r = await requestKlines(ep(), params, fo(), {})
        assert.deepStrictEqual([reqs.length, waits, r.kind], [4, [1000, 3000, 9000], 'ok'])
        script = [{ status: 400, body: { code: -1121, msg: 'Invalid symbol.' } }]
        reqs = []
        waits = []
        r = await requestKlines(ep(), params, fo(), {})
        assert.deepStrictEqual([reqs.length, waits, r.kind, r.httpStatus, r.code], [1, [], 'badRequest', 400, -1121])
        script = [{ status: 404, body: '<html>nf</html>' }]
        reqs = []
        r = await requestKlines(ep(), params, fo(), {})
        assert.deepStrictEqual([reqs.length, r.kind, r.httpStatus, r.code], [1, 'httpError', 404, null])
    })

    it('K7 逾時: 不回應之請求於timeRequest後中止(不永久卡住)並重試', async function() {
        //W13: 單一請求之逾時(自送出至收完回應)
        script = [{ hang: true }, { hang: true }]
        let t = Date.now()
        let r = await requestKlines(ep(), params, getFetchOpts({ timeRequest: 300, retryTimes: 1 }), {})
        assert.deepStrictEqual([reqs.length, waits, r.kind, r.attempts], [2, [1000], 'timeout', 2])
        //防懸置之上限(真實時鐘): 兩次逾時各 300 毫秒, 遠小於 30 秒
        assert.ok(Date.now() - t < 20000)
    })

    it('K8 連線不到(埠未監聽)為 network', async function() {
        //W14: 連線錯誤不算觀察
        let srv = http.createServer()
        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
        let p = srv.address().port
        await new Promise((resolve) => srv.close(resolve))
        let r = await requestKlines(`http://127.0.0.1:${p}/api/v3/klines`, params, getFetchOpts({ retryTimes: 1 }), {})
        assert.deepStrictEqual([r.kind, r.httpStatus, r.code, r.attempts, waits], ['network', null, 'ECONNREFUSED', 2, [1000]])
    })

    it('K9 classifyResult 之各類', function() {
        //W14
        let res = (status, data, headers = {}) => ({ response: { status, data, headers: new Headers(headers) }, err: null, aborted: false })
        assert.deepStrictEqual(classifyResult(res(200, [])), { kind: 'ok', httpStatus: 200, code: null, retryAfter: null, retry: false })
        assert.strictEqual(classifyResult(res(200, [[1], 2])).kind, 'invalidResponse')
        assert.strictEqual(classifyResult(res(200, { code: 0 })).kind, 'invalidResponse')
        assert.deepStrictEqual(classifyResult(res(429, { code: -1003 }, { 'retry-after': '5' })), { kind: 'rateLimited', httpStatus: 429, code: -1003, retryAfter: 5000, retry: true })
        assert.strictEqual(classifyResult(res(418, {})).retry, false)
        assert.deepStrictEqual(classifyResult(res(403, 'x')), { kind: 'blocked', httpStatus: 403, code: null, retryAfter: null, retry: true })
        assert.deepStrictEqual(classifyResult(res(400, { code: -1120 })), { kind: 'badRequest', httpStatus: 400, code: -1120, retryAfter: null, retry: false })
        assert.deepStrictEqual(classifyResult(res(500, { code: 'x' })), { kind: 'httpError', httpStatus: 500, code: null, retryAfter: null, retry: true })
        assert.strictEqual(classifyResult(res(451, {})).retry, false)
        assert.strictEqual(classifyResult({ response: null, err: { code: 'ECONNABORTED' }, aborted: false }).kind, 'timeout')
        assert.strictEqual(classifyResult({ response: null, err: { code: 'X' }, aborted: true }).kind, 'timeout')
        assert.deepStrictEqual(classifyResult({ response: null, err: { code: 'ECONNRESET' }, aborted: false }), { kind: 'network', httpStatus: null, code: 'ECONNRESET', retryAfter: null, retry: true })
    })

    it('K10 429 之 Retry-After 為 HTTP 日期時依其與現在之差等待(假時鐘); 無法解析者依退避(各寫法見K17~K19)', async function() {
        //W13: Retry-After(秒數或 HTTP 日期)不超過上限時依之
        let now = Date.parse('2026-03-01T00:00:00Z')
        install(now)
        try {
            script = [{ status: 429, body: {}, headers: { 'Retry-After': new Date(now + 7000).toUTCString() } }, { status: 200, body: [] }]
            let ctx = {}
            let r = await requestKlines(ep(), params, fo(), ctx)
            assert.deepStrictEqual([waits, r.kind, ctx.halted], [[7000], 'ok', undefined])
            //HTTP 日期超過上限(61秒後) ⇒ 停止
            script = [{ status: 429, body: {}, headers: { 'Retry-After': new Date(now + 61000).toUTCString() } }]
            waits = []
            ctx = {}
            r = await requestKlines(ep(), params, fo(), ctx)
            assert.deepStrictEqual([waits, r.attempts, ctx.halted], [[], 1, true])
            //無法解析 ⇒ 依退避
            script = [{ status: 429, body: {}, headers: { 'Retry-After': 'soon' } }, { status: 200, body: [] }]
            waits = []
            await requestKlines(ep(), params, fo(), {})
            assert.deepStrictEqual(waits, [1000])
        }
        finally {
            uninstall()
        }
    })

    it('K13 403(防火牆封鎖)重試用盡後停止本次執行; 重試期間轉為成功則不停止', async function() {
        //W13: 403 比照 429, 用盡重試 ⇒ 本次執行停止送出後續請求
        script = [{ status: 403, body: '<html>waf</html>' }, { status: 403, body: '<html>waf</html>' }, { status: 403, body: '<html>waf</html>' }, { status: 403, body: '<html>waf</html>' }]
        let ctx = {}
        let r = await requestKlines(ep(), params, fo(), ctx)
        assert.deepStrictEqual([reqs.length, waits, r.kind, r.httpStatus, ctx.halted, ctx.haltKind], [4, [1000, 3000, 9000], 'blocked', 403, true, 'blocked'])
        script = [{ status: 403, body: '<html>waf</html>' }, { status: 200, body: [] }]
        ctx = {}
        r = await requestKlines(ep(), params, fo(), ctx)
        assert.deepStrictEqual([r.kind, ctx.halted], ['ok', undefined])
    })


    it('K14 2xx 回應之後等待100毫秒(頻率節制; 經 requestRows 配K線之形狀), 非2xx之回應不等', async function() {
        //W13: delay(100)只在2xx回應後; W17: K線經 requestKlines 之行為同一般化前(1.0.80)
        let st = globalThis.setTimeout
        let ms = []
        globalThis.setTimeout = (fn, t, ...a) => {
            ms.push(t)
            return st(fn, t, ...a)
        }
        let n100 = async (s) => {
            ms = []
            script = s
            await requestKlines(ep(), params, fo(), {})
            return ms.filter((v) => v === 100).length
        }
        try {
            let a = await n100([{ status: 200, body: [[1, '1', '2', '0', '1', '3', 2, '4', 5, '6', '7', '0']] }])
            let b = await n100([{ status: 400, body: { code: -1121 } }])
            let c = await n100([{ status: 200, body: '<html>x</html>' }, { status: 200, body: [] }])
            let d = await n100([{ status: 500, body: 'x' }, { status: 200, body: [] }])
            assert.deepStrictEqual([a, b, c, d], [1, 0, 2, 1])
        }
        finally {
            globalThis.setTimeout = st
        }
    })

    it('K15 K線之回應形狀不因重試迴圈一般化而放寬: 2xx之物件陣列、含非陣列之列者為 invalidResponse 而重試, data 為 null', async function() {
        //W14、W17: K線之 ok 限回應為陣列且各列皆合格(資金費率之物件陣列不算; 各欄之判定見 api-downloadDataRows 之 RW1)
        let objs = [{ symbol: 'TESTUSDT', fundingTime: 1, fundingRate: '0.0001' }]
        let mixed = [[1, '1', '2', '0', '1', '3', 2, '4', 5, '6', '7', '0'], { code: -1 }]
        script = [{ status: 200, body: objs }, { status: 200, body: mixed }]
        let ctx = {}
        let r = await requestKlines(ep(), params, getFetchOpts({ retryTimes: 1 }), ctx)
        assert.deepStrictEqual([reqs.length, waits, r.kind, r.httpStatus, r.attempts, r.data, ctx.reachable], [2, [1000], 'invalidResponse', 200, 2, null, undefined])
    })

    it('K11 getFetchOpts:預設值; undefined與null用預設; 給了而無效改用預設(不拋); 整數類接受數字字串並轉為數值', function() {
        //輸入檢測規格 K3(執行參數無效改用預設)、K7(數字字串)、K4(其後使用轉換值); 任務書: retryTimes、timeRetry、timeRetryMax、timeRequest、netFailTimes 給了而無效改用預設(不拋)
        let def = { retryTimes: 3, timeRetry: 1000, timeRetryMax: 60000, timeRequest: 30000, netFailTimes: 3 }
        assert.deepStrictEqual(getFetchOpts({}), def)
        assert.deepStrictEqual(getFetchOpts(), def)
        assert.deepStrictEqual(getFetchOpts(null), def)
        assert.deepStrictEqual(getFetchOpts({ retryTimes: null, timeRequest: undefined, netFailTimes: null }), def)
        assert.deepStrictEqual(getFetchOpts({ retryTimes: 0, timeRetry: 0, timeRetryMax: 0, timeRequest: 1, netFailTimes: 0 }), { retryTimes: 0, timeRetry: 0, timeRetryMax: 0, timeRequest: 1, netFailTimes: 0 })
        //無效 ⇒ 該鍵用預設, 其餘鍵不受影響(各鍵獨立)
        let bad = [
            ['retryTimes', -1],
            ['retryTimes', 1.5],
            ['retryTimes', 'x'],
            ['retryTimes', ''],
            ['retryTimes', '0x10'],
            ['retryTimes', Infinity],
            ['retryTimes', NaN],
            ['retryTimes', true],
            ['retryTimes', {}],
            ['retryTimes', 4294967296],
            ['timeRetry', -1],
            ['timeRetry', 2147483648],
            ['timeRetryMax', NaN],
            ['timeRetryMax', 'abc'],
            ['timeRetryMax', 2147483648],
            ['timeRequest', 0],
            ['timeRequest', '0'],
            ['timeRequest', Infinity],
            ['timeRequest', 2147483648],
            ['netFailTimes', -1],
            ['netFailTimes', '1.5'],
            ['netFailTimes', '0b11'],
        ]
        for (let [k, v] of bad) {
            let r = null
            assert.doesNotThrow(() => {
                r = getFetchOpts({ retryTimes: 1, timeRetry: 2, timeRetryMax: 3, timeRequest: 4, netFailTimes: 5, [k]: v })
            }, `${k}=${String(v)}`)
            assert.deepStrictEqual(r, { retryTimes: 1, timeRetry: 2, timeRetryMax: 3, timeRequest: 4, netFailTimes: 5, [k]: def[k] }, `${k}=${String(v)}`)
        }
        //數字字串(去頭尾空白、小數點後全為0、科學記號之整數)轉為數值
        assert.deepStrictEqual(getFetchOpts({ retryTimes: '2', timeRetry: ' 50 ', timeRetryMax: '1e3', timeRequest: '200.0', netFailTimes: '0' }), { retryTimes: 2, timeRetry: 50, timeRetryMax: 1000, timeRequest: 200, netFailTimes: 0 })
        assert.strictEqual(Object.is(getFetchOpts({ retryTimes: '-0' }).retryTimes, 0), true)
        //不改寫輸入
        let o = { retryTimes: '2' }
        getFetchOpts(o)
        assert.deepStrictEqual(o, { retryTimes: '2' })
    })

    it('K12 downloadData(公開): 重試後成功回CSV, 重試後仍失敗回undefined(回傳型別不變), 選項無效時改用預設(不reject)、數字字串轉為數值', async function() {
        //downloadData 之回傳值不變; W13 套用於 downloadData
        script = [{ status: 500, body: 'x' }, { status: 200, body: [[1700000000000, '1.5', '2.5', '0.5', '1.25', '3', 1700000000000 + 14399999, '4', 5, '6', '7', '0']] }]
        let r = await downloadData(ep(), 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-15T00:00:00', '4h', { timeZone: 'UTC' })
        assert.strictEqual(r, '2023-11-14T22:13:20, 1.5, 2.5, 0.5, 1.25, 3, 2023-11-15T02:13:19, 4, 5, 6, 7')
        assert.deepStrictEqual(waits, [1000])
        script = [{ status: 500, body: 'x' }, { status: 500, body: 'x' }, { status: 500, body: 'x' }, { status: 500, body: 'x' }]
        let logs = []
        let log = console.log
        console.log = (...args) => {
            logs.push(args.join(' '))
        }
        try {
            r = await downloadData(ep(), 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-15T00:00:00', '4h', { timeZone: 'UTC' })
        }
        finally {
            console.log = log
        }
        assert.strictEqual(r, undefined)
        assert.deepStrictEqual(logs, ['can not get k-data for symbol[TESTUSDT] kind[httpError] status[500] code[null] attempts[4]', 'url ', 'invalid k-data for symbol[TESTUSDT]'])
        //retryTimes 無效(負數、小數、Infinity、'0x10')改用預設 3 次: 仍重試 3 次(共 4 次), 不 reject
        for (let v of [-1, 1.5, Infinity, '0x10']) {
            reqs = []
            script = [{ status: 500, body: 'x' }, { status: 500, body: 'x' }, { status: 500, body: 'x' }, { status: 500, body: 'x' }]
            let log2 = console.log
            console.log = () => {}
            try {
                r = await downloadData(ep(), 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-15T00:00:00', '4h', { timeZone: 'UTC', retryTimes: v })
            }
            finally {
                console.log = log2
            }
            assert.strictEqual(r, undefined, String(v))
            assert.strictEqual(reqs.length, 4, String(v))
        }
        //數字字串: retryTimes '1' 即 1 次重試(共 2 次)
        reqs = []
        script = [{ status: 500, body: 'x' }, { status: 500, body: 'x' }, { status: 500, body: 'x' }]
        let log3 = console.log
        console.log = () => {}
        try {
            r = await downloadData(ep(), 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-15T00:00:00', '4h', { timeZone: 'UTC', retryTimes: '1' })
        }
        finally {
            console.log = log3
        }
        assert.strictEqual(r, undefined)
        assert.strictEqual(reqs.length, 2)
    })

    it('K16 downloadData與downloadDataDetail: timeStart、timeEnd早於1970-01-01T00:00:00Z(文字之年份或換算之毫秒)與ISO形式以外之寫法即拒、不送請求; 1970年起之ISO寫法照送; 檢查順序不變', async function() {
        //W35: 時間下限1970-01-01T00:00:00Z; 文字之年份須>=1970, 且換算之毫秒須>=0. W38: 只收ISO形式之日期或時刻(逐寫法之收拒見 unit-timeText)
        let msg = (k) => `invalid ${k}: must be a date or time string YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss[.SSS]] (a time may end with Z or an offset such as +08:00) from 1970-01-01T00:00:00Z to 9999-12-31T23:59:59.999Z`
        let o = { timeZone: 'UTC', retryTimes: 0 }
        let ok = '2023-11-14T00:00:00'
        let is = (m) => (e) => e.message === m
        //bad, [值, 時區]: 兩判定皆不通過、只有文字判定擋得到、只有換算判定擋得到者
        let bad = [
            ['1969-12-31', 'UTC'], ['1969-12-31T23:59:59', 'UTC'], ['0099-12-31T23:59:59', 'UTC'], ['0000-01-01T00:00:00', 'UTC'], ['00991231', 'UTC'], ['0100-01-01T00:00:00', 'UTC'], ['1700000000000', 'UTC'], [' 1969-12-31', 'UTC'], ['12/31/1969', 'UTC'], ['1969-12-31T23:59:59Z', 'UTC'], ['-000050-01-01T00:00:00Z', 'UTC'], ['abc', 'UTC'],
            //時間函式庫把0075年解為1975年; 原生解析把'Jan 2 0010'解為2010年、把無年份者自行補年
            ['0075-06-15', 'UTC'], ['Jan 2 0010', 'UTC'], ['1/2/20', 'UTC'], ['Jan 2', 'UTC'],
            //只有文字判定擋得到: 換算後不早於下限而文字之年份為1969
            ['1969-12-31T23:00:00', 'Etc/GMT+5'], ['1969-12-31T20:00:00-05:00', 'UTC'],
            //年份>=1970而非ISO形式(修前由時間函式庫或原生Date自行解讀)
            ['20231114', 'UTC'], ['2023/11/14 00:00', 'UTC'], [' 2023-11-14', 'UTC'], ['Nov 14 2023', 'UTC'], ['11/14/2023', 'UTC'], ['+002023-11-14T00:00:00Z', 'UTC'], ['Tue, 14 Nov 2023 00:00:00 -0500', 'UTC'],
            //只有換算判定擋得到: 年份1970而依時區換算為負值
            ['1970-01-01T00:00:00', '+08:00'], ['1970-01-01', 'Asia/Taipei'], ['1970-01-01T07:59:59', 'Asia/Taipei'],
        ]
        for (let [v, timeZone] of bad) {
            let oz = { timeZone, retryTimes: 0 }
            await assert.rejects(downloadData(ep(), 'TESTUSDT', v, ok, '4h', oz), is(msg('timeStart')), `${v} ${timeZone}`)
            await assert.rejects(downloadData(ep(), 'TESTUSDT', ok, v, '4h', oz), is(msg('timeEnd')), `${v} ${timeZone}`)
        }
        //未給timeZone(Asia/Taipei)亦依該時區換算
        await assert.rejects(downloadData(ep(), 'TESTUSDT', '1970-01-01T00:00:00', ok, '4h', { retryTimes: 0 }), is(msg('timeStart')))
        //saveData所經之downloadDataDetail為同一判定
        await assert.rejects(downloadDataDetail(ep(), 'TESTUSDT', '0099-12-31T18:12:00', ok, '4h', o), is(msg('timeStart')))
        await assert.rejects(downloadDataDetail(ep(), 'TESTUSDT', ok, '1970-01-01T00:00:00', '4h', { timeZone: '+08:00', retryTimes: 0 }), is(msg('timeEnd')))
        assert.strictEqual(reqs.length, 0, '拒絕前不送請求')
        //順序: endpoint、symbol在timeStart之前, timeStart在timeEnd之前(文字與換算兩判定皆是), 文字判定在interval之前
        await assert.rejects(downloadData('', 'TESTUSDT', '1969-01-01T00:00:00', ok, '4h', o), is('invalid endpoint'))
        await assert.rejects(downloadData(ep(), '', '1969-01-01T00:00:00', ok, '4h', o), is('invalid symbol'))
        await assert.rejects(downloadData(ep(), 'TESTUSDT', '1969-01-01T00:00:00', '', '4h', o), is(msg('timeStart')))
        await assert.rejects(downloadData(ep(), 'TESTUSDT', ok, '1969-01-01T00:00:00', '', o), is(msg('timeEnd')))
        await assert.rejects(downloadData(ep(), 'TESTUSDT', '1970-01-01T00:00:00', '1970-01-01T01:00:00', '4h', { timeZone: '+08:00' }), is(msg('timeStart')))
        let log = console.log
        console.log = () => {}
        try {
            //恰為下限(毫秒0)者照送
            for (let [v, timeZone] of [['1970-01-01T00:00:00', 'UTC'], ['1970-01-01T08:00:00', 'Asia/Taipei']]) {
                reqs = []
                await downloadData(ep(), 'TESTUSDT', v, ok, '4h', { timeZone, retryTimes: 0 })
                assert.deepStrictEqual(reqs.map((q) => new URL(q, 'http://127.0.0.1').searchParams.get('startTime')), ['0'], `${v} ${timeZone}`)
            }
            //年份>=1970之ISO寫法照送
            for (let v of ['2023-11-14', '2023-11-14T00:00', '2023-11-14 00:00:00', '2023-11-14T00:00:00.000', '2023-11-14T00:00:00Z', '2023-11-14T00:00:00-05:00']) {
                reqs = []
                await downloadData(ep(), 'TESTUSDT', v, '2023-11-16', '4h', o)
                assert.strictEqual(reqs.length, 1, v)
            }
            reqs = []
            await downloadData(ep(), 'TESTUSDT', '2023-11-14', '2023-11-15 00:00', '4h', o)
            let u = new URL(reqs[0], 'http://127.0.0.1')
            assert.deepStrictEqual([u.searchParams.get('startTime'), u.searchParams.get('endTime')], [String(Date.parse('2023-11-14T00:00:00Z')), String(Date.parse('2023-11-15T00:00:00Z'))])
        }
        finally {
            console.log = log
        }
    })

    it('K20 重試次數極多時, 每次等待仍為有限值: timeRetry為0者恆為0, 其餘為timeRetryMax', async function() {
        //W13: 第i次重試前等timeRetry*3^(i-1)、不超過timeRetryMax; 修前約第650次起倍數溢位為Infinity, 乘以0得NaN
        let n = 700
        let run = async (o) => {
            script = Array.from({ length: n + 1 }, () => ({ status: 500, body: 'e' }))
            waits = []
            let r = await requestKlines(ep(), params, getFetchOpts({ retryTimes: n, ...o }), {})
            assert.deepStrictEqual([r.kind, r.attempts, waits.length], ['httpError', n + 1, n])
            return [...new Set(waits)]
        }
        assert.deepStrictEqual(await run({ timeRetry: 0 }), [0])
        assert.deepStrictEqual(await run({ timeRetry: 1000 }), [1000, 3000, 9000, 27000, 60000])
        assert.deepStrictEqual(await run({ timeRetry: 1000, timeRetryMax: 0 }), [0])
    })

    //retryOnce, 以429與所給之Retry-After回應一次, 其後成功; 回傳 [重試前之等待, 請求數, 是否停止, 停止之種類]
    let retryOnce = async (v) => {
        script = [{ status: 429, body: {}, headers: { 'Retry-After': v } }, { status: 200, body: [] }]
        reqs = []
        waits = []
        let ctx = {}
        await requestKlines(ep(), params, fo(), ctx)
        return [waits, reqs.length, ctx.halted === true, ctx.haltKind]
    }

    it('K17 Retry-After 不合文法(負數、小數、帶符號、夾帶文字、單位、空字串等)或日期不存在者視為未給: 依退避等1秒後重試, 不立即重試亦不停止', async function() {
        //W13: 只收非負整數秒與HTTP日期之三種寫法(名稱區分大小寫); 其餘依退避. 現在為2026-12-24, 下列日期若被進位則為多年之後而停止
        install(Date.parse('2026-12-24T00:00:00Z'))
        try {
            let bads = [
                '-5', '+5', '1.5', '1e1', '0x10', '5s', '5 s', '5;', 'abc', 'abc 5', 'abc 12', 'abc 1', 'soon', '',
                'Fri, 30 Feb 2031 00:00:00 GMT', 'Tue, 31 Feb 2099 00:00:00 GMT', 'Sunday, 30-Feb-31 00:00:00 GMT', 'Fri Feb 30 00:00:00 2031', //日期不存在
                'Thu, 24 Dec 2026 24:00:00 GMT', 'Thu, 24 Dec 2026 00:60:00 GMT', 'Thu, 24 Dec 2026 00:00:61 GMT', //時刻超出範圍
                '2026-12-24T00:00:07Z', '24 Dec 2026 00:00:07 GMT', 'Thu, 24 Dec 2026 00:00:07', 'Thu, 24 Dec 2026 00:00:07 +0800', 'thu, 24 dec 2026 00:00:07 gmt', 'Thu, 4 Dec 2031 00:00:07 GMT', 'Thu Dec 4 00:00:07 2031', //非三種寫法
            ]
            for (let v of bads) {
                assert.deepStrictEqual(await retryOnce(v), [[1000], 2, false, undefined], JSON.stringify(v))
            }
        }
        finally {
            uninstall()
        }
    })

    it('K18 Retry-After 多值只看第一項: 首項不合文法時視為未給, 不改看其後各項; 首項合格者依之', async function() {
        //W13、W24: 重複之標頭由Headers以', '串接
        install(Date.parse('2026-12-24T00:00:00Z'))
        try {
            for (let v of ['abc, 7', '-5, 7', ', 7', '1.5, 7', 'Fri, 30 Feb 2031 00:00:00 GMT, 7', 'Thu, 24 Dec 2026, 7']) {
                assert.deepStrictEqual(await retryOnce(v), [[1000], 2, false, undefined], v)
            }
            for (let [v, ms] of [['30, 120', 30000], ['7, abc', 7000], ['7 ,9', 7000], ['7\t, 9', 7000], ['0, 9', 0], ['Thu, 24 Dec 2026 00:00:07 GMT, 9', 7000], ['Thu Dec 24 00:00:08 2026, 9', 8000], ['Wed, 21 Oct 2015 07:28:00 GMT, 50', 0]]) {
                assert.deepStrictEqual(await retryOnce(v), [[ms], 2, false, undefined], v)
            }
        }
        finally {
            uninstall()
        }
    })

    it('K19 Retry-After 之合格寫法: 秒數與 IMF-fixdate、rfc850-date、asctime-date(皆為UTC); 過去之日期為0; 閏秒60可收; 超過上限(含位數過多)即停止', async function() {
        //W13
        install(Date.parse('2026-12-24T00:00:00Z'))
        try {
            let goods = [
                ['0', 0], ['7', 7000], ['007', 7000], ['60', 60000],
                ['Thu, 24 Dec 2026 00:00:07 GMT', 7000], ['Thursday, 24-Dec-26 00:00:08 GMT', 8000], ['Thu Dec 24 00:00:09 2026', 9000],
                ['Thu, 24 Dec 2026 00:00:60 GMT', 60000],
                ['Wed, 21 Oct 2015 07:28:00 GMT', 0], ['Sunday, 06-Nov-94 08:49:37 GMT', 0], ['Sun Nov  6 08:49:37 1994', 0], //過去(兩位數年94依現在取1994, 非2094)
            ]
            for (let [v, ms] of goods) {
                assert.deepStrictEqual(await retryOnce(v), [[ms], 2, false, undefined], v)
            }
            for (let v of ['61', '9'.repeat(400), 'Thu, 24 Dec 2026 00:01:01 GMT', 'Thursday, 24-Dec-26 00:01:01 GMT', 'Thu Dec 24 00:01:01 2026', 'Wednesday, 01-Jan-76 00:00:00 GMT']) { //兩位數年76為2076(未逾50年)
                assert.deepStrictEqual(await retryOnce(v), [[], 1, true, 'rateLimited'], v.slice(0, 40))
            }
        }
        finally {
            uninstall()
        }
    })

})
