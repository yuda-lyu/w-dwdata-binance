//對拍工具(資金費率): 比對「基準版」與「受測版」之 downloadFunding、saveFunding、readFunding、syncFunding、aggregateFunding 之外部可觀察行為是否逐位相同:
//請求序列(網址與全部標頭)、等待(timers.sleep 之毫秒數序列)、輸出樹(檔名、內容、本步是否寫入)、console 輸出、回傳值(含鍵序; 拋錯時為訊息)。
//用法: node test/tools/parityFunding.mjs --base <基準版之 src 資料夾> [--new ./src] [--quick] [--detail] [--mutate file|less|number|log|return|query|header|written|sleep]
//  --base 基準版之 src(例: 改動前之 src 複本; 其依賴須可自該處解析); --new 受測版之 src(預設 ./src); --quick 縮小矩陣;
//  --mutate 只動受測版之一項(多寫一檔、少一檔、檔內改一個數字、多印一行、回傳多一鍵、多一個查詢參數、多一個標頭、多寫一次未改內容之檔、多等待一次), 驗證本工具抓得到差異(應回報有差異, 離開碼 1)。
//案: 時區 × 時鐘(固定、前進式: 每讀一次「現在」前進1毫秒); 每案之步驟涵蓋月檔之首次落檔、分頁、無新筆、前進跨月、較新之不合格月檔(刪除與覆寫)、CRLF之既有月檔、
//    某頁失敗(重試與部分寫入)、寫檔失敗(saveError)、變更時區(全部重抓覆寫)、較舊之不合格月檔(readFunding拋錯), 每步後以 readFunding 讀回; 另含 downloadFunding、syncFunding 一輪、aggregateFunding(各週期與取得方式, 含拋錯之訊息)。
//修改時間: 兩版於不同之真實時刻寫檔, 故不比對修改時間之值, 改比對「本步是否寫入」(每步前把既有各檔之修改時間設為固定之舊時刻, 步後不同者即本步寫入)。
//全程只連本機假交易所(listen(0))與假時鐘, 不連真實交易所。暫存於 ./tmp/parityFunding/(結束時清除)。
import fs from 'fs'
import path from 'path'
import http from 'http'
import { pathToFileURL } from 'url'
import { RealDate, makeFakeClock, makeCapture, sha, listFiles as listTree } from './parityKit.mjs'


let args = process.argv.slice(2)
let argOf = (k, def) => {
    let i = args.indexOf(k)
    return i >= 0 && i + 1 < args.length ? args[i + 1] : def
}
let baseSrc = path.resolve(argOf('--base', ''))
let newSrc = path.resolve(argOf('--new', './src'))
let quick = args.indexOf('--quick') >= 0
let detail = args.indexOf('--detail') >= 0
let mutate = argOf('--mutate', '')
if (!fs.existsSync(path.join(baseSrc, 'saveFunding.mjs')) || !fs.existsSync(path.join(newSrc, 'saveFunding.mjs'))) {
    console.error('usage: node test/tools/parityFunding.mjs --base <src> [--new ./src] [--quick] [--detail] [--mutate <名稱>]')
    process.exit(2)
}

let H = 3600e3
let D = 24 * H
let root = path.resolve('./tmp/parityFunding')
let OLD_MTIME = new Date('2001-01-01T00:00:00Z')


//假時鐘: 取代全域 Date(無參數之 new Date() 與 Date.now() 取注入之時刻; step 非 0 時每讀一次前進 step 毫秒); 內建fetch內部之讀取不前進(見parityKit.mjs之makeFakeClock)
let { clock, FakeDate } = makeFakeClock(/node:internal\/deps\/undici\//)


//假交易所: 自2020-01-01起每8小時結算一次(晚3毫秒), 各筆之費率、標記價格依序號導出(逐筆相異); 序號為7之倍數者同一毫秒另有特別資金費率, 11之倍數者晚1毫秒另有特別資金費率;
//序號為5之倍數者標記價格為空字串, 13之倍數者不給費率種類; 只回時刻不晚於現在者; srv.failAfter 非 null 時 startTime 大於它之請求回 500
let E0 = RealDate.parse('2020-01-01T00:00:00Z')
let srv = { failAfter: null }
let events = (s, e, nowMs) => {
    let rs = []
    let i0 = Math.max(0, Math.floor((s - E0) / (8 * H)) - 1)
    for (let i = i0; ; i++) {
        let t = E0 + i * 8 * H + 3
        if (t > e || t > nowMs) {
            break
        }
        let k = i % 99991
        let base = { symbol: 'BTCUSDT', fundingTime: t, fundingRate: `${(k % 2 ? '-' : '')}0.000${100 + k % 899}${k % 7}`, markPrice: i % 5 === 0 ? '' : `${30000 + k}.${k % 97}`, rateType: 'Regular' }
        if (i % 13 === 0) {
            delete base.rateType
        }
        let list = [base]
        if (i % 7 === 0) {
            list.push({ symbol: 'BTCUSDT', fundingTime: t, fundingRate: `0.00${k % 9}1`, markPrice: `${30000 + k}.5`, rateType: 'Special' })
        }
        if (i % 11 === 0) {
            list.push({ symbol: 'BTCUSDT', fundingTime: t + 1, fundingRate: `-0.00${k % 9}2`, markPrice: '', rateType: 'Special' })
        }
        for (let v of list) {
            if (v.fundingTime >= s && v.fundingTime <= e && v.fundingTime <= nowMs) {
                rs.push(v)
            }
        }
    }
    return rs
}
let reqLog = []
let server = http.createServer((req, res) => {
    reqLog.push({ url: req.url, headers: req.headers })
    let u = new URL(req.url, 'http://127.0.0.1')
    let s = Number(u.searchParams.get('startTime'))
    let e = Number(u.searchParams.get('endTime'))
    let limit = Number(u.searchParams.get('limit'))
    if (srv.failAfter !== null && s > srv.failAfter) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end('{"code":-1}')
        return
    }
    let rs = events(s, e, clock.now).slice(0, limit) //不經 readNow, 免得伺服器端之讀取影響前進式時鐘
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(rs))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let endpoint = `http://127.0.0.1:${server.address().port}/fapi/v1/fundingRate`


//console 擷取(不輸出)
let cap = makeCapture()
let logs = cap.logs


//load, 各版之模組; 各版之 timers.sleep 換為記錄後立即完成(等待之毫秒數列入比對)
let sleeps = []
let load = async (src) => {
    let imp = async (n) => import(pathToFileURL(path.join(src, `${n}.mjs`)).href)
    let m = {
        downloadFunding: (await imp('downloadFunding')).default,
        saveFunding: (await imp('saveFunding')).default,
        readFunding: (await imp('saveFunding')).readFunding,
        syncFunding: (await imp('syncFunding')).default,
        aggregateFunding: (await imp('aggregateFunding')).default,
    }
    let timers = (await imp('timers')).default
    timers.sleep = async (ms) => {
        sleeps.push(ms)
    }
    return m
}
let sides = [
    { name: 'base', mod: await load(baseSrc) },
    { name: 'new', mod: await load(newSrc) },
]

//listFiles, 資料夾樹內之各項(絕對路徑, 排序; 資料夾以分隔字元結尾)
let listFiles = (fd) => listTree(fd, true)

//stamp, 步前把各檔之修改時間設為固定之舊時刻; snapshot, 資料夾樹之各項(資料夾以分隔字元結尾)與檔之大小、內容雜湊、本步是否寫入
let stamp = (fd) => {
    for (let p of listFiles(fd)) {
        if (!p.endsWith(path.sep)) {
            fs.utimesSync(p, OLD_MTIME, OLD_MTIME)
        }
    }
}
let snapshot = (fd) => listFiles(fd).map((p) => {
    let rel = path.relative(fd, p).split(path.sep).join('/')
    if (p.endsWith(path.sep)) {
        return `${rel}/`
    }
    let st = fs.statSync(p)
    return `${rel} ${st.size} ${sha(fs.readFileSync(p))} ${st.mtimeMs === OLD_MTIME.getTime() ? 'kept' : 'written'}`
})

//norm, 回傳值轉為字串(含鍵序), 絕對路徑換為 <ROOT>
let repOf = (fd) => (s) => s.split(fd).join('<ROOT>').split(fd.replace(/\\/g, '/')).join('<ROOT>')
let norm = (v, fd) => {
    let rep = repOf(fd)
    return JSON.stringify(v, (k, x) => (typeof x === 'string' ? rep(x) : x === undefined ? '<undefined>' : x))
}


//變異: 只套用於受測版(驗證本工具抓得到差異)
let fetchReal = globalThis.fetch
let fetchMutants = {
    header: (url, init) => fetchReal(url, { ...init, headers: { ...init.headers, 'X-Extra': '1' } }),
    query: (url, init) => fetchReal(`${url}&extra=1`, init),
}
let mutantApplied = 0
let beforeNew = () => {
    if (fetchMutants[mutate]) {
        globalThis.fetch = (url, init) => {
            mutantApplied++
            return fetchMutants[mutate](url, init)
        }
    }
    if (mutate === 'log') {
        mutantApplied++
        console.log('extra line')
    }
    if (mutate === 'sleep') {
        mutantApplied++
        sleeps.push(1)
    }
}
let afterNew = (fd, result) => {
    globalThis.fetch = fetchReal
    let files = listFiles(fd).filter((p) => p.endsWith('.csv'))
    if (mutate === 'file') {
        mutantApplied++
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(path.join(fd, 'extra.txt'), 'x', 'utf8')
    }
    if (mutate === 'less' && files.length > 0) {
        mutantApplied++
        fs.rmSync(files[files.length - 1])
    }
    if (mutate === 'number' && files.length > 0) {
        let t = fs.readFileSync(files[0], 'utf8')
        let t2 = t.replace(/\d(?=\D*$)/, (c) => String((Number(c) + 1) % 10))
        if (t2 !== t) {
            mutantApplied++
            fs.writeFileSync(files[0], t2, 'utf8')
            fs.utimesSync(files[0], OLD_MTIME, OLD_MTIME)
        }
    }
    if (mutate === 'written' && files.length > 0) {
        mutantApplied++
        fs.writeFileSync(files[0], fs.readFileSync(files[0]))
    }
    if (mutate === 'return' && result && typeof result === 'object') {
        mutantApplied++
        result.extra = 1
    }
}


//COVER, 基準版之觀察須出現之記號(各步驟確實走到月檔之各分支; 缺任一即離開碼 3, 「0處差異」不足採信)
let COVER = {
    '分頁(第2頁起)': (o) => o.reqs.filter((r) => r.url.indexOf('limit=50') >= 0).length >= 2,
    '某頁失敗(complete為false與page)': (o) => o.result.indexOf('"complete":false') >= 0 && o.result.indexOf('"page":') >= 0,
    '寫檔失敗(saveError)': (o) => o.result.indexOf('"kind":"saveError"') >= 0 && o.logs.some((l) => l.indexOf('can not save file') >= 0),
    '較新之不合格月檔被刪除': (o) => o.deleted === true,
    'CRLF之月檔被重寫': (o) => o.crlfRewritten === true,
    '無新筆之月不寫': (o) => o.tree.some((t) => t.endsWith(' kept')),
    'readFunding拋錯': (o) => o.result.indexOf('invalid funding file:') >= 0,
    'syncFunding完成一輪': (o) => o.logs.some((l) => l.indexOf('syncFunding finish') >= 0),
    'aggregateFunding有輸出之根': (o) => o.result.indexOf('"rateSum"') >= 0 || o.result.indexOf('"count"') >= 0,
    '等待(節制或重試)': (o) => o.sleeps.length > 0,
}
let covered = new Set()

let diffs = []
let nStep = 0
let nReq = 0
let nFile = 0
let nLog = 0
let nSleep = 0
let compare = (cid, step, a, b) => {
    for (let [k, f] of Object.entries(COVER)) {
        if (f(a)) {
            covered.add(k)
        }
    }
    nStep++
    nReq += a.reqs.length
    nFile += a.tree.length
    nLog += a.logs.length
    nSleep += a.sleeps.length
    let chk = (what, x, y) => {
        if (x !== y) {
            diffs.push(`${cid} ${step} ${what}`)
            if (detail && diffs.length <= 6) {
                diffs.push(`    基準=${String(x).slice(0, 400)}`)
                diffs.push(`    受測=${String(y).slice(0, 400)}`)
            }
        }
    }
    chk('requests(網址)', JSON.stringify(a.reqs.map((r) => r.url)), JSON.stringify(b.reqs.map((r) => r.url)))
    let hs = (rs) => JSON.stringify(rs.map((r) => Object.keys(r.headers).sort().map((k) => [k, r.headers[k]])))
    chk('headers(標頭)', hs(a.reqs), hs(b.reqs))
    chk('sleeps(等待)', JSON.stringify(a.sleeps), JSON.stringify(b.sleeps))
    chk('tree(檔名、內容、本步是否寫入)', JSON.stringify(a.tree), JSON.stringify(b.tree))
    chk('console', JSON.stringify(a.logs), JSON.stringify(b.logs))
    chk('result', a.result, b.result)
    chk('deleted(較新之不合格月檔是否刪除)', String(a.deleted), String(b.deleted))
    chk('crlf(CRLF之月檔是否重寫)', String(a.crlfRewritten), String(b.crlfRewritten))
}

//runBoth, 於同一假時鐘之某時刻以兩版各跑一次(基準版先), 比對兩版之觀察; prep(fd)於各版之資料夾先做竄改(不計入觀察)
let runBoth = async (cid, step, nowMs, f, prep = null) => {
    let out = []
    for (let s of sides) {
        let fd = path.join(root, cid, s.name)
        let pp = prep ? prep(fd) || {} : {}
        stamp(fd)
        reqLog = []
        cap.reset()
        sleeps = []
        clock.now = nowMs
        cap.capture()
        if (s.name === 'new') {
            beforeNew()
        }
        let result = null
        try {
            result = await f(s, fd)
        }
        catch (err) {
            result = { threw: String(err && err.message) }
        }
        cap.uncapture()
        if (s.name === 'new') {
            afterNew(fd, result)
        }
        let rep = repOf(fd)
        let deleted = pp.garbage ? !fs.existsSync(pp.garbage) : undefined
        let crlfRewritten = pp.crlf ? fs.readFileSync(pp.crlf, 'utf8').indexOf('\r') < 0 : undefined
        out.push({ reqs: reqLog.map((r) => ({ url: r.url, headers: r.headers })), sleeps: [...sleeps], logs: logs.map(rep), tree: snapshot(fd), result: norm(result, fd), deleted, crlfRewritten })
    }
    compare(cid, step, out[0], out[1])
}

//readBack, readFunding 之結果(拋錯時為訊息)
let readBack = (s, fd, timeZone) => {
    try {
        return s.mod.readFunding(fd, 'BTC', 'funding', { timeZone })
    }
    catch (err) {
        return { threw: String(err && err.message) }
    }
}

let monthTag = (ms, offsetMs) => {
    let d = new RealDate(ms + offsetMs)
    return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}01000000`
}

let TZS = quick ? ['Asia/Taipei', 'America/New_York'] : ['Asia/Taipei', 'UTC', 'America/New_York', 'Asia/Kathmandu']
let OFFSET = { 'Asia/Taipei': 8 * H, 'UTC': 0, 'America/New_York': -4 * H, 'Asia/Kathmandu': 5.75 * H } //只用於推算竄改之月(夏令之月)
let T0 = RealDate.parse('2026-06-17T09:17:23.456Z')
let dayStart = new RealDate(T0 - 70 * D).toISOString().slice(0, 10)
let fdFund = (fd) => path.join(fd, 'BTC', 'funding', 'fundingRate')

let t00 = performance.now()
fs.rmSync(root, { recursive: true, force: true })
globalThis.Date = FakeDate
for (let tz of TZS) {
    for (let adv of [false, true]) {
        clock.step = adv ? 1 : 0
        let cid = `${tz.replace(/\W/g, '-')}${adv ? '_adv' : ''}`
        let opt = (fd, extra = {}) => ({ dayStart, timeZone: tz, fdData: fd, limit: 50, useShowLog: !adv, ...extra })
        let save = (extra) => async (s, fd) => {
            let r = await s.mod.saveFunding('BTC', 'funding', endpoint, 'BTCUSDT', opt(fd, extra))
            return { save: r, read: readBack(s, fd, (extra && extra.timeZone) || tz) }
        }
        let n = 0
        srv.failAfter = null
        await runBoth(cid, `s${n++}-首次(分頁)`, T0, save())
        await runBoth(cid, `s${n++}-無新筆`, T0 + H, save())
        await runBoth(cid, `s${n++}-前進跨月`, T0 + 20 * D, save())
        //較新之不合格月檔: 未來之月(本次無筆, 應刪除)與本次有筆之月(應覆寫); 既有之最新月檔改為CRLF
        await runBoth(cid, `s${n++}-較新之不合格月檔與CRLF`, T0 + 25 * D, save(), (fd) => {
            let f = fdFund(fd)
            let files = listFiles(f).filter((p) => p.endsWith('.csv'))
            let last = files[files.length - 1]
            fs.writeFileSync(last, fs.readFileSync(last, 'utf8').split('\n').join('\r\n'), 'utf8')
            let garbage = path.join(f, `${monthTag(T0 + 120 * D, OFFSET[tz])}.csv`)
            fs.writeFileSync(garbage, 'garbage', 'utf8')
            return { garbage, crlf: last }
        })
        //某頁失敗: startTime 晚於 T0+30D 之請求回500(重試3次後停止), 已取得之頁照存
        srv.failAfter = T0 + 30 * D
        await runBoth(cid, `s${n++}-某頁失敗`, T0 + 40 * D, save({ limit: 20 }))
        srv.failAfter = null
        //寫檔失敗: 下一月之月檔之路徑為資料夾
        let tagNext = monthTag(T0 + 70 * D, OFFSET[tz])
        await runBoth(cid, `s${n++}-寫檔失敗`, T0 + 75 * D, save(), (fd) => {
            fs.mkdirSync(path.join(fdFund(fd), `${tagNext}.csv`), { recursive: true })
        })
        await runBoth(cid, `s${n++}-寫檔失敗後恢復`, T0 + 76 * D, save(), (fd) => {
            fs.rmSync(path.join(fdFund(fd), `${tagNext}.csv`), { recursive: true, force: true })
        })
        //變更時區: 既有月檔皆不合格, 自dayStart重抓覆寫
        let tz2 = tz === 'UTC' ? 'Asia/Taipei' : 'UTC'
        await runBoth(cid, `s${n++}-變更時區`, T0 + 77 * D, save({ timeZone: tz2 }))
        //較舊之不合格月檔: saveFunding不檢查, readFunding拋錯
        await runBoth(cid, `s${n++}-較舊之不合格月檔`, T0 + 78 * D, save({ timeZone: tz2 }), (fd) => {
            let files = listFiles(fdFund(fd)).filter((p) => p.endsWith('.csv'))
            fs.writeFileSync(files[0], 'x, 1', 'utf8')
        })
        //downloadFunding: 區間、無資料、某頁失敗、參數無效
        await runBoth(`${cid}_dl`, 'download', T0, async (s) => {
            let rs = []
            rs.push(await s.mod.downloadFunding(endpoint, 'BTCUSDT', '2026-03-01T00:00:00', '2026-04-15T12:00:00', { timeZone: tz, limit: 30 }))
            rs.push(await s.mod.downloadFunding(endpoint, 'BTCUSDT', '2019-03-01T00:00:00', '2019-03-02T00:00:00', { timeZone: tz }))
            srv.failAfter = RealDate.parse('2026-03-20T00:00:00Z')
            rs.push(await s.mod.downloadFunding(endpoint, 'BTCUSDT', '2026-03-01T00:00:00', '2026-04-15T12:00:00', { timeZone: tz, limit: 30, retryTimes: 1, useShowLog: true }))
            srv.failAfter = null
            for (let bad of [['x', 'BTCUSDT'], [endpoint, ''], [endpoint, 'BTCUSDT', { timeZone: 'X/Y' }], [endpoint, 'BTCUSDT', [1]], [endpoint, 'BTCUSDT', { proxy: false }]]) {
                try {
                    rs.push(await s.mod.downloadFunding(bad[0], bad[1], '2026-03-01T00:00:00', '2026-03-02T00:00:00', bad[2]))
                }
                catch (err) {
                    rs.push({ threw: String(err && err.message) })
                }
            }
            return rs
        })
        //syncFunding 一輪(useShowLog), 等其完成後停止
        await runBoth(`${cid}_sync`, 'sync', T0, async (s, fd) => {
            let sy = s.mod.syncFunding('BTC', 'funding', endpoint, 'BTCUSDT', { dayStart, timeZone: tz, fdData: fd, useShowLog: true, timeSyncInterval: 3600000 })
            sy.run()
            let t = RealDate.now()
            while (!logs.some((l) => l.indexOf('syncFunding finish') >= 0) && RealDate.now() - t < 20000) {
                await new Promise((resolve) => setTimeout(resolve, 5))
            }
            sy.stop()
            return { keys: Object.keys(sy), read: readBack(s, fd, tz) }
        })
        //aggregateFunding: 讀回之各筆依各週期與取得方式彙整(含拋錯之訊息)
        await runBoth(`${cid}_agg`, 'aggregate', T0, async (s) => {
            let recs = s.mod.readFunding(path.join(root, `${cid}_sync`, s.name), 'BTC', 'funding', { timeZone: tz })
            let rs = []
            for (let iv of ['1hr', '8hr', '1day', '1week']) {
                for (let af of ['auto', 'none', '1hr']) {
                    try {
                        rs.push(s.mod.aggregateFunding(recs, iv, { timeZone: tz, aggregateFrom: af, dayStart }))
                    }
                    catch (err) {
                        rs.push({ threw: String(err && err.message) })
                    }
                }
            }
            for (let bad of [[recs, '7m'], [{}, '1hr'], [[1], '1hr'], [recs, '1hr', { timeZone: 'X/Y' }], [recs, '1hr', { aggregateFrom: 'x' }], [recs, '1hr', null]]) {
                try {
                    rs.push(s.mod.aggregateFunding(bad[0], bad[1], bad[2]))
                }
                catch (err) {
                    rs.push({ threw: String(err && err.message) })
                }
            }
            return rs
        })
    }
}
globalThis.Date = RealDate
await new Promise((resolve) => {
    server.closeAllConnections()
    server.close(resolve)
})
fs.rmSync(root, { recursive: true, force: true })

let sec = Math.round((performance.now() - t00) / 1000)
console.log(`parityFunding: 時區 ${TZS.length} × 時鐘 2, 比對 ${nStep} 步, 請求 ${nReq} 次、等待 ${nSleep} 次、檔 ${nFile} 個、console ${nLog} 列(皆以基準版計); 差異 ${diffs.length} 處; ${sec}s${mutate ? `; 變異: ${mutate}(套用 ${mutantApplied} 次)` : ''}`)
for (let d of diffs.slice(0, 30)) {
    console.log('  DIFF', d)
}
let uncovered = Object.keys(COVER).filter((k) => !covered.has(k))
console.log(`分支記號 ${covered.size}/${Object.keys(COVER).length}${uncovered.length > 0 ? `; 未走到: ${uncovered.join('、')}` : ''}`)
if (uncovered.length > 0) {
    process.exit(3)
}
if (mutate && mutantApplied === 0) {
    console.log(`變異 ${mutate} 未套用`)
    process.exit(2)
}
process.exit(diffs.length === 0 ? 0 : 1)
