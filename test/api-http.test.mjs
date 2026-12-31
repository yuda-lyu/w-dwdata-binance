import assert from 'assert'
import fs from 'fs'
import http from 'http'
import net from 'net'
import path from 'path'
import util from 'util'
import zlib from 'zlib'
import { spawn } from 'child_process'
import diagCases from 'wsemi/src/_diagCases.mjs'
import timers from '../src/timers.mjs'
import { requestKlines, getFetchOpts } from '../src/requestKlines.mjs'
import downloadData from '../src/downloadData.mjs'
import WDwdataBinance from '../src/WDwdataBinance.mjs'


//規格: sgud/rule/rulebook.md W24(請求以Node內建fetch送出: 查詢字串與標頭、帳密、轉址、回應之解析、錯誤代碼、代理)、W26(寫入console之請求網址經遮罩); 全程只連本機之假伺服器

//OK, 一列K線
let OK = [[1699920000000, '1.5', '2.5', '0.5', '1.25', '3', 1699923599999, '4', 5, '6', '7', '0']]
let OK_CSV = '2023-11-14T00:00:00, 1.5, 2.5, 0.5, 1.25, 3, 2023-11-14T00:59:59, 4, 5, 6, 7'

//PARAMS, 查詢參數(鍵序即查詢字串之序)
let PARAMS = { symbol: 'TESTUSDT', startTime: 1, endTime: 2, interval: '4h', limit: 1000 }
let QS = 'symbol=TESTUSDT&startTime=1&endTime=2&interval=4h&limit=1000'

//script, 假伺服器依序回應之腳本(函數(req, res)); 用完後回always, 未給always者回200之空陣列(always與腳本只用於伺服器A)
let script = []
let always = null
let reqs = [] //假伺服器A、B收到之請求 { srv, url, headers }
let hung = []
let waits = []
let sleepReal = timers.sleep

let reply = (status, body, headers = {}) => (req, res) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
    res.end(body)
}

let listen = async (srv) => {
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
    return srv.address().port
}
let close = async (srv) => {
    srv.closeAllConnections()
    await new Promise((resolve) => srv.close(resolve))
}

//withLogs, 收集console.log之各列(引數以空白相接)
let withLogs = async (f) => {
    let log = console.log
    let rs = []
    console.log = (...a) => {
        rs.push(a.join(' '))
    }
    try {
        return { result: await f(), logs: rs }
    }
    finally {
        console.log = log
    }
}

describe('api-http', function() {
    let fdTmp = path.resolve('./test/_tmp/api-http')
    let srvA = null
    let srvB = null
    let pA = 0
    let pB = 0
    let pClosed = 0
    let A = () => `http://127.0.0.1:${pA}`
    let ep = () => `${A()}/api/v3/klines`

    //once, 送一次(不重試)並回傳分類
    let once = async (endpoint, extra = {}, params = PARAMS) => requestKlines(endpoint, params, getFetchOpts({ retryTimes: 0, timeRequest: 5000, ...extra }), {}, {})

    before(async function() {
        timers.sleep = async (ms) => {
            waits.push(ms)
        }
        let handler = (name) => (req, res) => {
            reqs.push({ srv: name, url: req.url, headers: req.headers })
            let f = name === 'A' && script.length > 0 ? script.shift() : (name === 'A' && always !== null ? always : reply(200, '[]'))
            f(req, res)
        }
        srvA = http.createServer(handler('A'))
        srvB = http.createServer(handler('B'))
        pA = await listen(srvA)
        pB = await listen(srvB)
        let tmp = net.createServer()
        pClosed = await listen(tmp)
        await new Promise((resolve) => tmp.close(resolve))
    })

    beforeEach(function() {
        script = []
        always = null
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
        await close(srvA)
        await close(srvB)
        fs.rmSync(fdTmp, { recursive: true, force: true })
    })

    it('H1 查詢字串依參數之鍵序組(非ASCII以UTF-8百分比編碼); 端點之既有查詢保留並以&接上、#以後不送; 明給Accept: application/json、不送Authorization', async function() {
        //W24: 查詢字串與標頭
        let cases = [
            [ep(), PARAMS, `/api/v3/klines?${QS}`],
            [`${ep()}?a=1&b=%20x+y`, PARAMS, `/api/v3/klines?a=1&b=%20x+y&${QS}`],
            [`${ep()}?`, PARAMS, `/api/v3/klines?${QS}`],
            [`${ep()}#frag`, PARAMS, `/api/v3/klines?${QS}`],
            [`${ep()}?a=1#frag`, PARAMS, `/api/v3/klines?a=1&${QS}`],
            [`  ${ep()}  `, PARAMS, `/api/v3/klines?${QS}`],
            [ep(), { ...PARAMS, symbol: '1000PEPE_240628' }, `/api/v3/klines?${QS.replace('TESTUSDT', '1000PEPE_240628')}`],
            [ep(), { ...PARAMS, symbol: '幣安USDT' }, `/api/v3/klines?${QS.replace('TESTUSDT', `${encodeURIComponent('幣安')}USDT`)}`],
            [ep(), { ...PARAMS, symbol: 'A B&c=d#e' }, `/api/v3/klines?${QS.replace('TESTUSDT', 'A+B%26c%3Dd%23e')}`],
        ]
        for (let [e, params, exp] of cases) {
            reqs = []
            let r = await once(e, {}, params)
            assert.deepStrictEqual([r.kind, reqs.map((v) => v.url)], ['ok', [exp]], e)
            assert.deepStrictEqual([reqs[0].headers.accept, reqs[0].headers.authorization], ['application/json', undefined], e)
        }
    })

    it('H2 端點含帳密者以Authorization(Basic)送出(百分比解碼; 解不出者原樣), 請求網址不帶帳密', async function() {
        //W24: 帳密(內建fetch不接受網址內帳密)
        let basic = (s) => `Basic ${Buffer.from(s).toString('base64')}`
        let cases = [
            ['user:p%40ss%3Aword', 'user:p@ss:word'],
            ['user', 'user:'],
            [':secret', ':secret'],
            ['%E4%B8%AD:%E6%96%87', '中:文'],
            ['a%E0%A4:b', 'a%E0%A4:b'],
        ]
        for (let [userinfo, exp] of cases) {
            reqs = []
            let r = await once(`http://${userinfo}@127.0.0.1:${pA}/api/v3/klines`)
            assert.deepStrictEqual([r.kind, reqs.map((v) => [v.url, v.headers.authorization])], ['ok', [[`/api/v3/klines?${QS}`, basic(exp)]]], userinfo)
        }
    })

    it('H3 轉址: 跟隨至最終網址; 同源者保留Authorization, 跨源者不帶', async function() {
        //W24: 轉址
        let basic = `Basic ${Buffer.from('u:p').toString('base64')}`
        for (let status of [301, 302, 307, 308]) {
            reqs = []
            script = [reply(status, '', { Location: '/moved' })]
            let r = await once(`http://u:p@127.0.0.1:${pA}/api/v3/klines`)
            assert.deepStrictEqual([r.kind, reqs.map((v) => [v.srv, v.url, v.headers.authorization])], ['ok', [['A', `/api/v3/klines?${QS}`, basic], ['A', '/moved', basic]]], `${status}`)
        }
        reqs = []
        script = [reply(302, '', { Location: `http://127.0.0.1:${pB}/b` })]
        let r = await once(`http://u:p@127.0.0.1:${pA}/api/v3/klines`)
        assert.deepStrictEqual([r.kind, reqs.map((v) => [v.srv, v.url, v.headers.authorization])], ['ok', [['A', `/api/v3/klines?${QS}`, basic], ['B', '/b', undefined]]])
        //無Location之3xx原樣回報
        script = [reply(302, 'no')]
        r = await once(ep())
        assert.deepStrictEqual([r.kind, r.httpStatus], ['httpError', 302])
    })

    it('H4 回應之解析: 不論Content-Type皆嘗試JSON(含BOM與gzip、br、deflate), 非JSON、空本體、204為invalidResponse, 非2xx之JSON本體取其code', async function() {
        //W24: 回應之解析; W14: 分類
        let body = JSON.stringify(OK)
        let good = [
            reply(200, body),
            reply(200, body, { 'Content-Type': 'text/plain' }),
            reply(200, `\u{FEFF}${body}`),
            reply(200, zlib.gzipSync(body), { 'Content-Encoding': 'gzip' }),
            reply(200, zlib.brotliCompressSync(body), { 'Content-Encoding': 'br' }),
            reply(200, zlib.deflateSync(body), { 'Content-Encoding': 'deflate' }),
        ]
        for (let [i, f] of good.entries()) {
            script = [f]
            let r = await once(ep())
            assert.deepStrictEqual([r.kind, r.data], ['ok', OK], `合格第${i}案`)
        }
        let bad = [
            reply(200, '<html>challenge</html>', { 'Content-Type': 'text/html' }),
            reply(200, '[[1,2,'),
            reply(200, ''),
            reply(200, '"[]"'),
            reply(200, 'null'),
            reply(204, ''),
        ]
        for (let [i, f] of bad.entries()) {
            script = [f]
            let r = await once(ep())
            assert.deepStrictEqual([r.kind, r.data], ['invalidResponse', null], `不合格第${i}案`)
        }
        script = [reply(400, '{"code":-1121,"msg":"Invalid symbol."}')]
        let r = await once(ep())
        assert.deepStrictEqual([r.kind, r.httpStatus, r.code], ['badRequest', 400, -1121])
        script = [reply(500, '<html>x</html>')]
        r = await once(ep())
        assert.deepStrictEqual([r.kind, r.httpStatus, r.code], ['httpError', 500, null])
    })

    it('H5 重複之Retry-After標頭取第一個(秒數與HTTP日期)', async function() {
        //W13: Retry-After; W24: 標頭以Headers讀取(重複者以', '串接)
        script = [reply(429, '{}', { 'Retry-After': ['7', '9'] }), reply(200, '[]')]
        let r = await requestKlines(ep(), PARAMS, getFetchOpts({ retryTimes: 1 }), {}, {})
        assert.deepStrictEqual([r.kind, waits], ['ok', [7000]])
        //第一個為過去之日期(等0), 第二個遠在未來(超過上限即停止): 取第一個
        waits = []
        let ctx = {}
        script = [reply(429, '{}', { 'Retry-After': ['Wed, 21 Oct 2015 07:28:00 GMT', 'Wed, 21 Oct 2065 07:28:00 GMT'] }), reply(200, '[]')]
        r = await requestKlines(ep(), PARAMS, getFetchOpts({ retryTimes: 1 }), ctx, {})
        assert.deepStrictEqual([r.kind, waits, ctx.halted], ['ok', [0], undefined])
        //單一日期(內含逗號)不被拆開
        waits = []
        ctx = {}
        script = [reply(429, '{}', { 'Retry-After': 'Wed, 21 Oct 2065 07:28:00 GMT' })]
        r = await requestKlines(ep(), PARAMS, getFetchOpts({ retryTimes: 1 }), ctx, {})
        assert.deepStrictEqual([r.kind, waits, ctx.halted], ['rateLimited', [], true])
    })

    it('H6 取不到回應之分類與代碼: 連線被拒、中斷、逾時、解壓失敗、無法解析之回應與網址、不支援之協定、轉址過多', async function() {
        //W24: 錯誤代碼; W14: network與timeout
        let cut = (chunked) => (req, res) => {
            res.writeHead(200, chunked ? { 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json', 'Content-Length': '500' })
            res.write('[[1,2', () => setImmediate(() => req.socket.destroy()))
        }
        let hang = (req, res) => {
            hung.push(res)
        }
        let headersThenHang = (req, res) => {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.write('[[')
            hung.push(res)
        }
        let loop = (req, res) => {
            script.unshift(loop)
            reply(302, '', { Location: '/loop' })(req, res)
        }
        let cases = [
            ['refused', [], `http://127.0.0.1:${pClosed}/k`, {}, ['network', 'ECONNREFUSED']],
            ['refused-localhost', [], `http://localhost:${pClosed}/k`, {}, ['network', 'ECONNREFUSED']],
            ['destroy', [(req) => req.socket.destroy()], null, {}, ['network', 'ECONNRESET']],
            ['cut-length', [cut(false)], null, {}, ['network', 'ERR_BAD_RESPONSE']],
            ['cut-chunked', [cut(true)], null, {}, ['network', 'ERR_BAD_RESPONSE']],
            ['bad-gzip', [reply(200, 'xxxxxxxx', { 'Content-Encoding': 'gzip' })], null, {}, ['network', 'Z_DATA_ERROR']],
            ['hang', [hang], null, { timeRequest: 200 }, ['timeout', 'ERR_CANCELED']],
            ['body-hang', [headersThenHang], null, { timeRequest: 200 }, ['timeout', 'ERR_CANCELED']],
            ['garbage', [(req) => req.socket.end('not an http response\r\n\r\n')], null, {}, ['network', null]],
            ['invalid-url', [], 'abc', {}, ['network', 'ERR_INVALID_URL']],
            ['no-scheme', [], `127.0.0.1:${pA}/k`, {}, ['network', 'ERR_INVALID_URL']],
            ['ftp', [], `ftp://127.0.0.1:${pA}/k`, {}, ['network', 'ERR_BAD_REQUEST']],
            ['data', [], 'data:application/json,[]', {}, ['network', 'ERR_BAD_REQUEST']],
            ['redirect-loop', [loop], null, {}, ['network', 'ERR_FR_TOO_MANY_REDIRECTS']],
        ]
        for (let [id, sc, e, extra, exp] of cases) {
            script = [...sc]
            let r = await once(e === null ? ep() : e, extra)
            assert.deepStrictEqual([r.kind, r.code, r.httpStatus, r.response, r.data], [...exp, null, null, null], id)
        }
    })

    it('H7 內建fetch之連線、回應標頭與本體之上限逾時歸為timeout; 未回應即中斷為ECONNRESET; 無代碼者null', async function() {
        //W24: 錯誤代碼之對應(各上限秒數長, 以替身拋出內建fetch之錯誤形狀; 實測見sgud/exp/experience_20261201.md)
        let real = globalThis.fetch
        let cases = [
            [{ code: 'UND_ERR_CONNECT_TIMEOUT' }, ['timeout', 'ETIMEDOUT']],
            [{ code: 'UND_ERR_HEADERS_TIMEOUT' }, ['timeout', 'ETIMEDOUT']],
            [{ code: 'UND_ERR_BODY_TIMEOUT' }, ['timeout', 'ETIMEDOUT']],
            [{ code: 'ETIMEDOUT' }, ['timeout', 'ETIMEDOUT']],
            [{ code: 'UND_ERR_SOCKET' }, ['network', 'ECONNRESET']],
            [{ code: 'ENOTFOUND' }, ['network', 'ENOTFOUND']],
            [{ code: 'constructor' }, ['network', 'constructor']],
            [{ code: 7 }, ['network', null]],
            [undefined, ['network', null]],
        ]
        try {
            for (let [cause, exp] of cases) {
                globalThis.fetch = async () => {
                    throw Object.assign(new TypeError('fetch failed'), { cause })
                }
                let r = await once(ep())
                assert.deepStrictEqual([r.kind, r.code], exp, JSON.stringify(cause))
            }
        }
        finally {
            globalThis.fetch = real
        }
    })

    it('H8 downloadData之訊息: 取不到回應時不帶端點網址; 2xx而無數據時印最終網址(轉址後, 經遮罩), 不帶帳密', async function() {
        //W24: 訊息; 錯誤訊息不帶網址; W26: 遮罩
        let run = (e) => withLogs(() => downloadData(e, 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-14T01:59:59', '1h', { timeZone: 'UTC', retryTimes: 0 }))
        let q = 'symbol=TESTUSDT&startTime=1699920000000&endTime=1699927199000&interval=1h&limit=1000'
        let r = await run(`http://127.0.0.1:${pClosed}/secret-path`)
        assert.deepStrictEqual([r.result, r.logs], [undefined, ['can not get k-data for symbol[TESTUSDT] kind[network] status[null] code[ECONNREFUSED] attempts[1]', 'url ', 'invalid k-data for symbol[TESTUSDT]']])
        r = await run(ep())
        assert.deepStrictEqual([r.result, r.logs], [undefined, [`url ${ep()}?${q}`, 'invalid k-data for symbol[TESTUSDT]']])
        script = [reply(302, '', { Location: `http://127.0.0.1:${pB}/b?z=1` })]
        r = await run(ep())
        assert.deepStrictEqual(r.logs, [`url http://127.0.0.1:${pB}/b?z=***`, 'invalid k-data for symbol[TESTUSDT]'])
        r = await run(`http://u:SECRET@127.0.0.1:${pA}/api/v3/klines`)
        assert.deepStrictEqual(r.logs, [`url ${ep()}?${q}`, 'invalid k-data for symbol[TESTUSDT]'])
        //合格之回應照常轉為CSV
        script = [reply(200, JSON.stringify(OK))]
        r = await run(ep())
        assert.deepStrictEqual([r.result, r.logs], [OK_CSV, []])
    })

    it('H9 代理為行程層級: NODE_USE_ENV_PROXY=1或--use-env-proxy時經HTTP_PROXY之代理(NO_PROXY之主機除外), 未啟用時直連', async function() {
        //W25: 代理由執行環境之內建fetch處理; 子行程之環境先清除各代理變數
        //經代理之形式依Node版本而異(對http端點, 24為CONNECT建立通道, 26為以完整網址轉送), 皆屬經代理; 故代理兩者皆支援, 斷言只記請求經代理送往哪個主機, 不釘形式
        let proxied = []
        let proxy = http.createServer((req, res) => {
            let u = URL.canParse(req.url) ? new URL(req.url) : null
            proxied.push(u ? u.host : `${req.method} ${req.url}`)
            if (!u) {
                res.writeHead(502)
                res.end()
                return
            }
            let up = http.request({ host: u.hostname, port: u.port, method: req.method, path: u.pathname + u.search, headers: { ...req.headers, host: u.host } }, (r) => {
                res.writeHead(r.statusCode, r.headers)
                r.pipe(res)
            })
            up.on('error', () => res.destroy())
            req.pipe(up)
        })
        proxy.on('connect', (req, client, head) => {
            proxied.push(req.url)
            let [host, port] = req.url.split(':')
            let up = net.connect(Number(port), host, () => {
                client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
                up.write(head)
                up.pipe(client)
                client.pipe(up)
            })
            up.on('error', () => client.destroy())
            client.on('error', () => up.destroy())
        })
        let pp = await listen(proxy)
        let P = `http://127.0.0.1:${pp}`
        let child = path.resolve('./test/tools/httpChild.mjs')
        let run = (env, flags = []) => new Promise((resolve, reject) => {
            let e = {}
            for (let [k, v] of Object.entries(process.env)) {
                if (!/^(https?|all|no)_proxy$|^node_use_env_proxy$|^node_options$/i.test(k)) {
                    e[k] = v
                }
            }
            let c = spawn(process.execPath, [...flags, child, ep()], { env: { ...e, ...env }, windowsHide: true })
            let out = ''
            c.stdout.on('data', (d) => {
                out += d
            })
            let guard = setTimeout(() => c.kill(), 30000)
            c.on('error', reject)
            c.on('close', (code) => {
                clearTimeout(guard)
                resolve({ code, result: out.split('\n').find((l) => l.startsWith('RESULT ')) })
            })
        })
        try {
            let cases = [
                ['NODE_USE_ENV_PROXY=1', { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: P }, [], [`127.0.0.1:${pA}`]],
                ['--use-env-proxy', { HTTP_PROXY: P }, ['--use-env-proxy'], [`127.0.0.1:${pA}`]],
                ['NO_PROXY', { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: P, NO_PROXY: '127.0.0.1' }, [], []],
                ['未啟用', { HTTP_PROXY: P, HTTPS_PROXY: P }, [], []],
            ]
            for (let [id, env, flags, exp] of cases) {
                proxied = []
                reqs = []
                script = [reply(200, JSON.stringify(OK))]
                let r = await run(env, flags)
                assert.deepStrictEqual([r.code, r.result, proxied, reqs.length], [0, `RESULT ${OK_CSV}`, exp, 1], id)
            }
        }
        finally {
            await close(proxy)
        }
    })

    it('H10 url訊息經遮罩: 端點與轉址網址自帶之查詢值(任意鍵名與大小寫、百分比編碼之鍵名、無=之段、分號分隔)及帳密不出現; 自組之symbol、startTime、endTime、interval、limit照常可讀; 路徑照常; 送出之請求不受影響', async function() {
        //W26: 寫入console之請求網址經遮罩
        let run = (e) => withLogs(() => downloadData(e, 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-14T01:59:59', '1h', { timeZone: 'UTC', retryTimes: 0 }))
        let q = 'symbol=TESTUSDT&startTime=1699920000000&endTime=1699927199000&interval=1h&limit=1000'
        let none = (url) => [`url ${url}`, 'invalid k-data for symbol[TESTUSDT]']

        //各鍵名與大小寫(值逐筆相異); 與自組參數同名而大小寫不同者亦遮
        let names = [
            'token', 'Token', 'TOKEN', 'access_token', 'refreshToken', 'apiKey', 'apikey', 'APIKEY', 'api_key', 'API-KEY', 'x-api-key',
            'signature', 'Signature', 'SIGNATURE', 'sig', 'X-Amz-Signature', 'key', 'Key', 'KEY', 'secret', 'client_secret', 'password', 'PassWd', 'pwd',
            'authorization', 'auth', 'sessionid', 'code', 'to%6Ben', 'timestamp', 'Symbol', 'SYMBOL', 'starttime', 'EndTime', 'Interval', 'LIMIT',
        ]
        let vals = names.map((n, i) => `Zq${i}secret${i * 7}`)
        let own = names.map((n, i) => `${n}=${vals[i]}`).join('&')
        let r = await run(`${ep()}?${own}`)
        assert.deepStrictEqual(r.logs, none(`${ep()}?${names.map((n) => `${n}=***`).join('&')}&${q}`))
        assert.deepStrictEqual(vals.filter((v) => r.logs.join('\n').includes(v)), [])
        assert.deepStrictEqual(reqs.map((v) => v.url), [`/api/v3/klines?${own}&${q}`], '送出之請求保留原值')

        //其他形狀: [端點之查詢字串, 訊息中該段應為, 不得出現者]
        let forms = [
            ['?Zbare1', '?***', ['Zbare1']],
            ['?a=Zsa;signature=Zsb;token=Zsc;Zsd', '?a=***;signature=***;token=***;***', ['Zsa', 'Zsb', 'Zsc', 'Zsd']],
            ['?x=Zqa?Zqb', '?x=***?***', ['Zqa', 'Zqb']],
            ['?Zbq1?limit=5', '?***?limit=5', ['Zbq1']],
            ['?limit=5?signature=Zlq', '?limit=5?signature=***', ['Zlq']],
            ['?symbol=ABC;signature=Zls', '?symbol=ABC;signature=***', ['Zls']],
            ['?signature=Zeq==&sig=Zer=Zes', '?signature=***&sig=***', ['Zeq', 'Zer', 'Zes']],
            ['?key=Zpc%2FZpd%3D', '?key=***', ['Zpc', 'Zpd']],
            ['?token=%E7%A7%98Zcjk&key=秘鑰', '?token=***&key=***', ['Zcjk', '%E7%A7%98', '秘鑰', '%E9%91%B0']],
            ['?token=\'Zqt"&key=[Zbk]', '?token=***&key=***', ['Zqt', 'Zbk']],
            //沒有值之段(無'=', 或'='之後只有'=', 例如整段即權杖而帶base64之補位)整段遮罩; 值含'='以外之字元者保留名稱
            ['?Zb64a==', '?***', ['Zb64a']],
            ['?Zb64b=&limit=5', '?***&limit=5', ['Zb64b']],
            ['?a=1&Zb64c===;sig==Zeq1', '?a=***&***;sig=***', ['Zb64c', 'Zeq1']],
            ['?token=&x=&flag', '?***&***&***', ['flag']],
            ['?apiKey=Zhh#Zfrag', '?apiKey=***', ['Zhh', 'Zfrag']],
        ]
        for (let [qs, exp, secrets] of forms) {
            r = await run(`${ep()}${qs}`)
            assert.deepStrictEqual(r.logs, none(`${ep()}${exp}&${q}`), qs)
            assert.deepStrictEqual(secrets.filter((v) => r.logs.join('\n').includes(v)), [], qs)
        }

        //路徑照常顯示(含分號與&分隔之有值與無值之段), 只遮第一個?起之值
        for (let p of ['/p;a=b&c=d/klines', '/p;m;a=b&n/klines', '/p/klines;m']) {
            r = await run(`${A()}${p}?token=Zpt`)
            assert.deepStrictEqual(r.logs, none(`${A()}${p}?token=***&${q}`), p)
        }

        //帳密(以Authorization送出)與查詢秘密值並存
        reqs = []
        r = await run(`http://user:Zpw9@127.0.0.1:${pA}/api/v3/klines?apiKey=Zak9`)
        assert.deepStrictEqual(r.logs, none(`${ep()}?apiKey=***&${q}`))
        assert.deepStrictEqual(reqs.map((v) => [v.url, v.headers.authorization]), [[`/api/v3/klines?apiKey=Zak9&${q}`, `Basic ${Buffer.from('user:Zpw9').toString('base64')}`]])

        //轉址後之網址(簽章類查詢值)同樣遮罩; 沒有查詢字串之轉址網址原樣
        script = [reply(302, '', { Location: `http://127.0.0.1:${pB}/b?X-Amz-Signature=Zr1&limit=5&token=Zr2` })]
        r = await run(ep())
        assert.deepStrictEqual(r.logs, none(`http://127.0.0.1:${pB}/b?X-Amz-Signature=***&limit=5&token=***`))
        script = [reply(302, '', { Location: '/final;v=1&w=2' })]
        r = await run(ep())
        assert.deepStrictEqual(r.logs, none(`${A()}/final;v=1&w=2`))
        //路徑內之憑證鍵值對由內建之憑證樣式遮罩
        script = [reply(302, '', { Location: '/token=Zpath1/klines' })]
        r = await run(ep())
        assert.deepStrictEqual([r.logs.join('\n').includes('Zpath1'), r.logs[0].startsWith(`url ${A()}/token=***`)], [false, true])

        //2xx而回應不合格
        script = [reply(200, '<html>x</html>')]
        r = await run(`${ep()}?signature=Zinv`)
        assert.deepStrictEqual(r.logs, ['invalid response for symbol[TESTUSDT]', 'can not get k-data for symbol[TESTUSDT] kind[invalidResponse] status[200] code[null] attempts[1]', ...none(`${ep()}?signature=***&${q}`)])
    })

    it('H11 送出請求之六個公開函數於各種回應下, console各列(log、warn、error)皆不含端點帶入之帳密與查詢秘密值', async function() {
        //W26: 寫入console之任何一列皆不含端點之秘密
        let wdd = WDwdataBinance()
        let secrets = ['Zu11pw', 'Zu11tok', 'Zu11sig', 'Zu11key', Buffer.from('u:Zu11pw').toString('base64')]
        let qsS = 'token=Zu11tok&signature=Zu11sig&key=Zu11key'
        let epOf = (port) => `http://u:Zu11pw@127.0.0.1:${port}/api?${qsS}`
        let shown = 'token=***&signature=***&key=***&symbol=TESTUSDT&'
        let dayStart = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
        let kinds = [
            ['empty', reply(200, '[]'), pA],
            ['invalid', reply(200, '<html>x</html>'), pA],
            ['badRequest', reply(400, '{"code":-1121}'), pA],
            ['serverError', reply(500, 'e'), pA],
            ['rateLimited', reply(429, '{}', { 'Retry-After': '1' }), pA],
            ['redirect', reply(302, '', { Location: `http://127.0.0.1:${pB}/b?${qsS}` }), pA],
            ['refused', null, pClosed],
        ]
        let lines = []
        let waiter = null
        let real = { log: console.log, warn: console.warn, error: console.error }
        //sync, 啟動同步任務一輪, 以其結束訊息為同步點(防懸置上限30秒)
        let sync = (p, done) => new Promise((resolve, reject) => {
            let guard = setTimeout(() => reject(new Error(`timeout waiting for ${done}`)), 30000)
            waiter = (line) => {
                if (line === done) {
                    clearTimeout(guard)
                    waiter = null
                    resolve()
                }
            }
            p.run()
            p.stop()
        })
        let kopt = (id) => ({ fdData: path.join(fdTmp, id), dayStart, timeZone: 'UTC', interval: '1day', retryTimes: 1, useShowLog: true })
        let fopt = (id) => ({ fdData: path.join(fdTmp, id), dayStart, timeZone: 'UTC', retryTimes: 1, useShowLog: true, timeRequestGap: 0 })
        let fns = [
            ['downloadData', (e) => wdd.downloadData(e, 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-14T01:59:59', '1h', { timeZone: 'UTC', retryTimes: 1, useShowLog: true })],
            ['saveData', (e, id) => wdd.saveData('S', 'price', e, 'TESTUSDT', '1day', kopt(id))],
            ['syncData', (e, id) => sync(wdd.syncData('S', 'price', e, 'TESTUSDT', { ...kopt(id), timeSyncInterval: 600000 }), 'syncData finish')],
            ['downloadFunding', (e) => wdd.downloadFunding(e, 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-14T23:59:59', fopt('dl'))],
            ['saveFunding', (e, id) => wdd.saveFunding('S', 'funding', e, 'TESTUSDT', fopt(id))],
            ['syncFunding', (e, id) => sync(wdd.syncFunding('S', 'funding', e, 'TESTUSDT', { ...fopt(id), timeSyncInterval: 600000 }), 'syncFunding finish')],
        ]
        try {
            for (let k of Object.keys(real)) {
                console[k] = (...a) => {
                    let line = util.format(...a)
                    lines.push(line)
                    if (waiter !== null) {
                        waiter(line)
                    }
                }
            }
            for (let [fn, call] of fns) {
                for (let [kind, f, port] of kinds) {
                    let id = `${fn}-${kind}`
                    always = f
                    reqs = []
                    lines = []
                    await call(epOf(port), id)
                    let all = lines.join('\n')
                    assert.ok(lines.length > 0, `${id} 應有訊息`)
                    assert.deepStrictEqual(secrets.filter((v) => all.includes(v)), [], `${id}\n${all}`)
                    if (kind !== 'refused') {
                        assert.ok(reqs.some((v) => v.url.includes(qsS)) && reqs.some((v) => v.headers.authorization === `Basic ${secrets[4]}`), `${id} 請求應帶原值`)
                    }
                    if ((fn === 'downloadData' || fn === 'saveData' || fn === 'syncData') && (kind === 'empty' || kind === 'invalid')) {
                        assert.ok(lines.some((v) => v.startsWith(`url http://127.0.0.1:${pA}/api?${shown}`)), `${id} 應印遮罩後之網址\n${all}`)
                    }
                }
            }
        }
        finally {
            Object.assign(console, real)
        }
    })

    it('H12 wsemi診斷遮罩共用語料之固定秘密置於端點之帳密與查詢字串: url訊息不含任一秘密', async function() {
        //W26; 跨套件規格〈診斷輸出與遮罩〉D5: 以同一語料跑本套件宣告之路徑
        let s = diagCases.secrets()
        let pw = encodeURIComponent(s.password)
        let qs = [`password=${pw}`, `token=${s.token}`, `k=${s.num}`, `p=${encodeURIComponent(s.path)}`, `dsn=${s.url}`, `x=${s.username}:${s.password}`].join('&')
        let r = await withLogs(() => downloadData(`http://${s.username}:${pw}@127.0.0.1:${pA}/api?${qs}`, 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-14T01:59:59', '1h', { timeZone: 'UTC', retryTimes: 0 }))
        let q = 'symbol=TESTUSDT&startTime=1699920000000&endTime=1699927199000&interval=1h&limit=1000'
        assert.deepStrictEqual(r.logs, [`url ${A()}/api?password=***&token=***&k=***&p=***&dsn=***?sslpassword=***&application_name=***&x=***&${q}`, 'invalid k-data for symbol[TESTUSDT]'])
        let secrets = [s.username, s.password, pw, s.token, String(s.num), 'Ssl8kLm3', 'db.example.com', 'db01']
        assert.deepStrictEqual(secrets.filter((v) => r.logs.join('\n').includes(v)), [])
        assert.ok(reqs.length === 1 && reqs[0].url.includes(s.token), '請求帶原值')
    })

})
