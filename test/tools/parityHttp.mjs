//HTTP行為對拍工具: 比對「基準版」與「現行版」於回應異常與網路異常時之外部可觀察行為:
//分類(kind、httpStatus、code、attempts、是否停止)、重試前之等待、console輸出、downloadData之回傳、請求序列(方法與查詢字串), 標頭另列。
//成功路徑之全矩陣(檔案、修改時間、回傳)用parity.mjs; 本工具只走requestKlines與downloadData。
//用法: node test/tools/parityHttp.mjs --base <基準版之src資料夾> [--new ./src] [--only <案名所含字串>] [--detail] [--slow] [--no-tls]
//  --base 基準版之src(其依賴須可自該處解析, 例如舊版之HTTP用戶端套件須裝於其上層之node_modules); --new 受測版之src(預設./src)
//  --slow 另跑連線逾時案(連向文件保留位址192.0.2.1, 約半分鐘); --no-tls 不跑自簽憑證案(該案以openssl產生憑證)
//全程只連本機假伺服器(listen(0))與保留位址, 不連真實交易所。暫存於./tmp/parityHttp/(結束時清除)。離開碼: 0全同, 1有差異(--detail列出), 2用法錯誤。
import fs from 'fs'
import path from 'path'
import http from 'http'
import https from 'https'
import net from 'net'
import zlib from 'zlib'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'


let args = process.argv.slice(2)
let argOf = (k, def) => {
    let i = args.indexOf(k)
    return i >= 0 && i + 1 < args.length ? args[i + 1] : def
}
let baseSrc = path.resolve(argOf('--base', ''))
let newSrc = path.resolve(argOf('--new', './src'))
let only = argOf('--only', '')
let detail = args.indexOf('--detail') >= 0
let slow = args.indexOf('--slow') >= 0
let noTls = args.indexOf('--no-tls') >= 0
if (!fs.existsSync(path.join(baseSrc, 'requestKlines.mjs')) || !fs.existsSync(path.join(newSrc, 'requestKlines.mjs'))) {
    console.error('usage: node test/tools/parityHttp.mjs --base <src> [--new ./src] [--only <字串>] [--detail] [--slow] [--no-tls]')
    process.exit(2)
}

let root = path.resolve('./tmp/parityHttp')
fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(root, { recursive: true })

//K線之一列(開盤毫秒導出各欄)
let row = (o) => [o, `${o % 997}.1`, `${o % 997}.7`, `${o % 997}.0`, `${o % 997}.3`, '5.05', o + 3599999, '6.2', 7, '8.01', '9.02', '0']
let rows = [row(Date.UTC(2023, 10, 14, 0)), row(Date.UTC(2023, 10, 14, 1))]
let okBody = JSON.stringify(rows)


//假伺服器: 每案給一個依序回應之腳本; 元素為函數(req, res); 用完後沿用最後一個
let script = []
let reqLog = []
let hung = []
let handler = (name) => (req, res) => {
    reqLog.push({ srv: name, method: req.method, url: req.url, headers: req.headers })
    let f = script.length > 1 ? script.shift() : script[0]
    if (name === 'B') {
        f = reply(200, okBody)
    }
    else if (req.url.startsWith('/ok')) {
        f = reply(200, okBody)
    }
    f(req, res)
}
let reply = (status, body, headers = {}) => (req, res) => {
    let h = { 'Content-Type': 'application/json', ...headers }
    res.writeHead(status, h)
    res.end(body)
}
let hang = () => (req, res) => {
    hung.push(res)
}
let headersThenHang = () => (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.write('[[')
    hung.push(res)
}
let destroy = () => (req) => {
    req.socket.destroy()
}
let destroyMidBody = (chunked) => (req, res) => {
    res.writeHead(200, chunked ? { 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json', 'Content-Length': '500' })
    res.write('[[1,2', () => setImmediate(() => req.socket.destroy()))
}
let garbage = () => (req) => {
    req.socket.end('not an http response\r\n\r\n')
}

let listen = async (srv, host = '127.0.0.1') => {
    await new Promise((resolve) => srv.listen(0, host, resolve))
    return srv.address().port
}
let srvA = http.createServer(handler('A'))
let srvB = http.createServer(handler('B'))
let pA = await listen(srvA)
let pB = await listen(srvB)
//closed, 未監聽之埠
let tmpSrv = net.createServer()
let pClosed = await listen(tmpSrv)
await new Promise((resolve) => tmpSrv.close(resolve))

//自簽憑證之https伺服器
let srvT = null
let pT = 0
if (!noTls) {
    let k = path.join(root, 'k.pem')
    let c = path.join(root, 'c.pem')
    let r = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '1', '-subj', '/CN=localhost'], { windowsHide: true, stdio: 'ignore', timeout: 20000 })
    if (r.status === 0) {
        srvT = https.createServer({ key: fs.readFileSync(k), cert: fs.readFileSync(c) }, handler('T'))
        pT = await listen(srvT)
    }
}

let A = `http://127.0.0.1:${pA}`
let ep = `${A}/api/v3/klines`

//案: [名稱, 腳本, 端點(預設ep), 參數覆蓋(symbol)]
let cases = [
    ['200-klines', [reply(200, okBody)]],
    ['200-empty-array', [reply(200, '[]')]],
    ['200-html', [reply(200, '<html>challenge</html>', { 'Content-Type': 'text/html' })]],
    ['200-bad-json', [reply(200, '[[1,2,')]],
    ['200-empty-body', [reply(200, '')]],
    ['200-json-object', [reply(200, '{"code":0,"msg":"x"}')]],
    ['200-json-string', [reply(200, '"[]"')]],
    ['200-json-null', [reply(200, 'null')]],
    ['200-bom', [reply(200, `\u{FEFF}${okBody}`)]],
    ['200-text-plain-json', [reply(200, okBody, { 'Content-Type': 'text/plain' })]],
    ['200-gzip', [reply(200, zlib.gzipSync(okBody), { 'Content-Encoding': 'gzip' })]],
    ['200-br', [reply(200, zlib.brotliCompressSync(okBody), { 'Content-Encoding': 'br' })]],
    ['200-deflate', [reply(200, zlib.deflateSync(okBody), { 'Content-Encoding': 'deflate' })]],
    ['200-bad-gzip', [reply(200, 'xxxxxxxx', { 'Content-Encoding': 'gzip' })]],
    ['201-klines', [reply(201, okBody)]],
    ['204', [reply(204, '')]],
    ['304', [reply(304, '')]],
    ['429-retry-after-7', [reply(429, '{"code":-1003}', { 'Retry-After': '7' }), reply(200, okBody)]],
    ['429-retry-after-60', [reply(429, '{"code":-1003}', { 'Retry-After': '60' }), reply(200, okBody)]],
    ['429-retry-after-61', [reply(429, '{"code":-1003}', { 'Retry-After': '61' })]],
    ['429-retry-after-0', [reply(429, '{"code":-1003}', { 'Retry-After': '0' }), reply(200, okBody)]],
    ['429-retry-after-spaces', [reply(429, '{}', { 'Retry-After': '  7  ' }), reply(200, okBody)]],
    ['429-retry-after-past-date', [reply(429, '{}', { 'Retry-After': 'Wed, 21 Oct 2015 07:28:00 GMT' }), reply(200, okBody)]],
    ['429-retry-after-far-date', [reply(429, '{}', { 'Retry-After': 'Wed, 21 Oct 2065 07:28:00 GMT' })]],
    ['429-retry-after-bad', [reply(429, '{}', { 'Retry-After': 'soon' }), reply(200, okBody)]],
    ['429-retry-after-empty', [reply(429, '{}', { 'Retry-After': '' }), reply(200, okBody)]],
    ['429-retry-after-twice', [reply(429, '{}', { 'Retry-After': ['7', '9'] }), reply(200, okBody)]],
    ['429-retry-after-twice-date', [reply(429, '{}', { 'Retry-After': ['Wed, 21 Oct 2015 07:28:00 GMT', 'Wed, 21 Oct 2065 07:28:00 GMT'] }), reply(200, okBody)]],
    ['429-no-header-exhaust', [reply(429, '{"code":-1003}')]],
    ['418-retry-after', [reply(418, '{"code":-1003}', { 'Retry-After': '1' })]],
    ['403-html-exhaust', [reply(403, '<html>waf</html>', { 'Content-Type': 'text/html' })]],
    ['403-then-200', [reply(403, 'x'), reply(200, okBody)]],
    ['400-code', [reply(400, '{"code":-1121,"msg":"Invalid symbol."}')]],
    ['400-code-string', [reply(400, '{"code":"-1121"}')]],
    ['401', [reply(401, '{"code":-2014}')]],
    ['404-html', [reply(404, '<html>nf</html>', { 'Content-Type': 'text/html' })]],
    ['451', [reply(451, '{"code":-1}')]],
    ['500-exhaust', [reply(500, 'e')]],
    ['502-503-504-200', [reply(502, 'e'), reply(503, '{"code":-1001}'), reply(504, ''), reply(200, okBody)]],
    ['301-relative', [reply(301, '', { Location: '/ok' })]],
    ['302-cross-origin', [reply(302, '', { Location: `http://127.0.0.1:${pB}/b?x=1` })]],
    ['307-same-origin', [reply(307, '', { Location: '/ok?y=2' })]],
    ['308-same-origin', [reply(308, '', { Location: '/ok' })]],
    ['302-no-location', [reply(302, 'no')]],
    ['302-loop', [reply(302, '', { Location: '/loop' })]],
    ['hang', [hang()]],
    ['headers-then-body-hang', [headersThenHang()]],
    ['destroy-before-response', [destroy()]],
    ['destroy-mid-body-length', [destroyMidBody(false)]],
    ['destroy-mid-body-chunked', [destroyMidBody(true)]],
    ['garbage-response', [garbage()]],
    ['refused-127', [reply(200, '[]')], `http://127.0.0.1:${pClosed}/api/v3/klines`],
    ['refused-localhost', [reply(200, '[]')], `http://localhost:${pClosed}/api/v3/klines`],
    ['dns-fail', [reply(200, '[]')], 'http://nonexistent.invalid/api/v3/klines'],
    ['url-no-scheme', [reply(200, '[]')], 'abc'],
    ['url-host-port-no-scheme', [reply(200, '[]')], `127.0.0.1:${pA}/api`],
    ['url-ftp', [reply(200, '[]')], `ftp://127.0.0.1:${pA}/api`],
    ['url-bad-ipv6', [reply(200, '[]')], 'http://[bad/api'],
    ['url-bad-port', [reply(200, '[]')], 'http://127.0.0.1:99999/api'],
    ['bad-port-6000', [reply(200, '[]')], 'http://127.0.0.1:6000/api'],
    ['credentials', [reply(200, okBody)], `http://user:p%40ss%3Aword@127.0.0.1:${pA}/api/v3/klines`],
    ['credentials-user-only', [reply(200, okBody)], `http://user@127.0.0.1:${pA}/api/v3/klines`],
    ['credentials-password-only', [reply(200, okBody)], `http://:secret@127.0.0.1:${pA}/api/v3/klines`],
    ['credentials-unicode', [reply(200, okBody)], `http://%E4%B8%AD:%E6%96%87@127.0.0.1:${pA}/api/v3/klines`],
    ['credentials-same-origin-redirect', [reply(302, '', { Location: '/ok' })], `http://u:p@127.0.0.1:${pA}/api/v3/klines`],
    ['credentials-cross-origin-redirect', [reply(302, '', { Location: `http://127.0.0.1:${pB}/b` })], `http://u:p@127.0.0.1:${pA}/api/v3/klines`],
    ['credentials-empty-result', [reply(200, '[]')], `http://u:p@127.0.0.1:${pA}/api/v3/klines`],
    ['endpoint-with-query', [reply(200, '[]')], `${ep}?a=1&b=%20x+y`],
    ['endpoint-with-hash', [reply(200, '[]')], `${ep}#frag`],
    ['endpoint-trailing-question', [reply(200, '[]')], `${ep}?`],
    ['endpoint-query-and-hash', [reply(200, '[]')], `${ep}?a=1#frag`],
    ['endpoint-upper-host', [reply(200, '[]')], `HTTP://127.0.0.1:${pA}/API/V3/klines`],
    ['endpoint-dot-segments', [reply(200, '[]')], `${A}/x/../api/./v3/klines`],
    ['endpoint-space-unicode-path', [reply(200, '[]')], `${A}/a b/中/klines`],
    ['endpoint-localhost-empty', [reply(200, '[]')], `http://localhost:${pA}/api/v3/klines`],
    ['endpoint-surrounding-spaces', [reply(200, '[]')], `  ${ep}  `],
    ['symbol-plain', [reply(200, '[]')], ep, '1000PEPE_240628'],
    ['symbol-unicode', [reply(200, '[]')], ep, '币安人生USDT'],
    ['symbol-dash-dot', [reply(200, '[]')], ep, 'a-b.c_d*e'],
    ['symbol-reserved', [reply(200, '[]')], ep, 'A B&c=d#e?f/g%h+i'],
    ['symbol-colon-comma', [reply(200, '[]')], ep, 'a:b$c,d!e\'f(g)h~i@j'],
]
if (srvT) {
    cases.push(['tls-self-signed', [reply(200, '[]')], `https://localhost:${pT}/api/v3/klines`])
}
if (slow) {
    cases.push(['connect-timeout', [reply(200, '[]')], 'http://192.0.2.1/api/v3/klines', 'TESTUSDT', { timeRequest: 28000, retryTimes: 0 }])
}
cases = cases.filter((c) => c[0].indexOf(only) >= 0)


let load = async (src) => {
    let imp = async (n) => import(pathToFileURL(path.join(src, n)).href)
    let rk = await imp('requestKlines.mjs')
    let dd = await imp('downloadData.mjs')
    let tm = (await imp('timers.mjs')).default
    return { requestKlines: rk.requestKlines, getFetchOpts: rk.getFetchOpts, downloadData: dd.default, timers: tm }
}
let sides = [
    { name: 'base', mod: await load(baseSrc) },
    { name: 'new', mod: await load(newSrc) },
]

let logs = []
let consoleReal = { log: console.log, warn: console.warn, error: console.error }
let capture = () => {
    logs = []
    for (let k of ['log', 'warn', 'error']) {
        console[k] = (...a) => {
            logs.push(`${k}: ${a.map((v) => (v instanceof Error ? `${v.name}: ${v.message}` : typeof v === 'string' ? v : JSON.stringify(v))).join(' ')}`)
        }
    }
}
let uncapture = () => Object.assign(console, consoleReal)

//withLimit, 單案上限30秒
let withLimit = (p, ms = 30000) => new Promise((resolve, reject) => {
    let t = setTimeout(() => reject(new Error('case timeout')), ms)
    p.then((v) => {
        clearTimeout(t)
        resolve(v)
    }, (e) => {
        clearTimeout(t)
        reject(e)
    })
})

let freeHung = () => {
    for (let r of hung) {
        r.destroy()
    }
    hung = []
}

let observe = async (side, c) => {
    let [, sc, e = ep, symbol = 'TESTUSDT', extra = {}] = c
    let fo = side.mod.getFetchOpts({ retryTimes: 1, timeRetry: 5, timeRequest: 700, ...extra })
    let waits = []
    side.mod.timers.sleep = async (ms) => {
        waits.push(ms)
    }
    let o = {}
    //分類
    script = [...sc]
    reqLog = []
    capture()
    try {
        let ctx = {}
        let r = await withLimit(side.mod.requestKlines(e, { symbol, startTime: 1699920000000, endTime: 1699927199999, interval: '1h', limit: 1000 }, fo, ctx, {}), 50000)
        o.class = { kind: r.kind, httpStatus: r.httpStatus, code: r.code, attempts: r.attempts, halted: ctx.halted || false, haltKind: ctx.haltKind || null, data: r.data }
    }
    catch (err) {
        o.class = { threw: String(err && err.message) }
    }
    uncapture()
    freeHung()
    o.waits = waits.splice(0)
    o.reqs = reqLog.map((r) => `${r.srv} ${r.method} ${r.url}`)
    o.headers = reqLog.map((r) => r.headers)
    //downloadData
    script = [...sc]
    reqLog = []
    capture()
    try {
        o.result = await withLimit(side.mod.downloadData(e, symbol, '2023-11-14T00:00:00', '2023-11-14T01:59:59', '1h', { timeZone: 'UTC', retryTimes: 1, timeRetry: 5, timeRequest: 700, ...extra }), 50000)
    }
    catch (err) {
        o.result = { threw: String(err && err.message) }
    }
    uncapture()
    freeHung()
    o.waits2 = waits.splice(0)
    o.reqs2 = reqLog.map((r) => `${r.srv} ${r.method} ${r.url}`)
    o.logs = logs.slice()
    o.headers2 = reqLog.map((r) => r.headers)
    return o
}

let diffCases = []
let headerDiffs = new Map()
let table = []
for (let c of cases) {
    let out = []
    for (let s of sides) {
        out.push(await observe(s, c))
    }
    let [a, b] = out
    let fields = ['class', 'waits', 'reqs', 'result', 'waits2', 'reqs2', 'logs']
    let bad = fields.filter((f) => JSON.stringify(a[f]) !== JSON.stringify(b[f]))
    //標頭: 逐請求比對, 差異之(名稱, 基準值, 受測值)彙整列出
    for (let [ha, hb] of [[a.headers, b.headers], [a.headers2, b.headers2]]) {
        for (let i = 0; i < Math.min(ha.length, hb.length); i++) {
            let names = new Set([...Object.keys(ha[i]), ...Object.keys(hb[i])])
            for (let n of names) {
                if (ha[i][n] !== hb[i][n]) {
                    let key = `${n} | 基準=${JSON.stringify(ha[i][n])} | 受測=${JSON.stringify(hb[i][n])}`
                    if (!headerDiffs.has(key)) {
                        headerDiffs.set(key, new Set())
                    }
                    headerDiffs.get(key).add(c[0])
                }
            }
        }
    }
    let sum = (o) => (o.class.threw ? `threw ${o.class.threw}` : `${o.class.kind}/${o.class.httpStatus}/${o.class.code}/n=${o.class.attempts}${o.class.halted ? '/halt' : ''} w=[${o.waits.join(',')}] reqs=${o.reqs.length}`)
    table.push(`${bad.length ? 'DIFF' : 'same'} ${c[0]} :: base ${sum(a)} :: new ${sum(b)}${bad.length ? ` :: 不同之欄 ${bad.join(',')}` : ''}`)
    if (bad.length) {
        diffCases.push({ name: c[0], bad, a, b })
    }
}

for (let s of [srvA, srvB, srvT]) {
    if (s) {
        s.closeAllConnections()
        await new Promise((resolve) => s.close(resolve))
    }
}
fs.rmSync(root, { recursive: true, force: true })
try {
    let d = path.resolve('./tmp')
    if (fs.existsSync(d) && fs.readdirSync(d).length === 0) {
        fs.rmdirSync(d)
    }
}
catch (err) {
    //忽略
}

for (let l of table) {
    console.log(l)
}
console.log(`--- 標頭差異(名稱 | 基準值 | 受測值 | 出現之案數)`)
for (let [k, v] of [...headerDiffs.entries()].sort()) {
    console.log(`  ${k} | ${v.size}案`)
}
if (detail) {
    for (let d of diffCases) {
        console.log(`### ${d.name}`)
        for (let f of d.bad) {
            console.log(`  [${f}] 基準=${JSON.stringify(d.a[f]).slice(0, 600)}`)
            console.log(`  [${f}] 受測=${JSON.stringify(d.b[f]).slice(0, 600)}`)
        }
    }
}
console.log(`parityHttp: 案 ${cases.length}, 行為有差異 ${diffCases.length} 案${diffCases.length ? `: ${diffCases.map((d) => d.name).join(', ')}` : ''}; 標頭差異 ${headerDiffs.size} 種`)
process.exit(diffCases.length === 0 ? 0 : 1)
