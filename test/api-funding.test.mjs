import assert from 'assert'
import fs from 'fs'
import path from 'path'
import http from 'http'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import timers from '../src/timers.mjs'
import downloadFunding, { fundingPace, fetchFundingRows } from '../src/downloadFunding.mjs'
import saveFunding, { FUNDING_FOLDER, readFunding } from '../src/saveFunding.mjs'
import syncFunding from '../src/syncFunding.mjs'
import aggregateFunding from '../src/aggregateFunding.mjs'
import saveData from '../src/saveData.mjs'
import { install, setNow, uninstall } from './tools/fakeClock.mjs'
import { withFault, snap } from './tools/fsFault.mjs'
import WDwdataBinance from '../src/WDwdataBinance.mjs'


//規格: sgud/rule/rulebook.md W17(下載: 分頁、起訖、回應之形狀、重試與停止)、W18(頻率)、W19(落檔、續抓、完整性、不合格之月檔、寫檔失敗)、W20(readFunding、syncFunding)、W21(彙整之界線同K線)、W22(參數檢測)、W43(讀不到月檔者失敗)
//全程只連本機假交易所(listen(0))與假時鐘, 不連真實交易所; 重試與節制之等待由 timers.sleep 注入(記錄毫秒數並令假時鐘前進, 不真的等待)

let H = 3600 * 1000
let T0 = Date.parse('2020-01-01T00:00:00Z')
let fdRoot = path.resolve('./test/_tmp/api-funding')

//REG, 合成之一般資金費率(各欄逐筆相異): 第1~60筆之前隔8小時、第61~90筆隔4小時、第91筆隔3小時、其後隔1小時(共1000筆, 跨台北與UTC之1~3月); 時刻晚於整點0~12毫秒; 前12筆之標記價格為空字串
let REG = []
let t = T0
for (let i = 0; i < 1000; i++) {
    if (i > 0) {
        t += (i <= 60 ? 8 : i <= 90 ? 4 : i === 91 ? 3 : 1) * H
    }
    REG.push({
        symbol: 'TESTUSDT',
        fundingTime: t + (i * 7) % 13,
        fundingRate: `${i % 3 === 0 ? '-' : ''}0.${String(10000 + 137 * i).padStart(8, '0')}`,
        markPrice: i < 12 ? '' : `${7000 + i}.${String((i * 7919) % 100000000).padStart(8, '0')}`,
        rateType: 'Regular',
    })
}
//SPECIALS, 特別資金費率(同交易所之實況: 與一般者相差數毫秒至1秒, 亦假設可能同一毫秒): 第9、400筆同一毫秒, 第200筆晚3毫秒, 第600筆晚1000毫秒
let special = (i, dt) => ({ symbol: 'TESTUSDT', fundingTime: REG[i].fundingTime + dt, fundingRate: `-0.00${String(i).padStart(6, '0')}`, markPrice: `${9000 + i}.5`, rateType: 'Special' })
let SPECIALS = [special(9, 0), special(200, 3), special(400, 0), special(600, 1000)]
//SERIES, 依時刻排序(同一毫秒者一般在前)
let SERIES = REG.concat(SPECIALS).sort((a, b) => a.fundingTime - b.fundingTime)
let ft = (i) => REG[i].fundingTime
let upTo = (ms) => SERIES.filter((v) => v.fundingTime <= ms)
let between = (s, e) => SERIES.filter((v) => v.fundingTime >= s && v.fundingTime <= e)

//isoIn, 不經dayjs之時間字串(固定偏移, 分鐘), 供對照
let isoIn = (ms, offMin) => new Date(ms + offMin * 60000).toISOString().slice(0, 19)

//recOf, 對照之一筆(同downloadFunding之回傳)
let recOf = (v, offMin) => ({
    time: isoIn(v.fundingTime, offMin),
    timeMs: v.fundingTime,
    rate: Number(v.fundingRate),
    rateText: v.fundingRate,
    markPrice: v.markPrice === '' ? null : Number(v.markPrice),
    rateType: v.rateType,
})
let recs = (vs, offMin) => vs.map((v) => recOf(v, offMin))

//lineOf, 對照之月檔之一列(固定偏移)
let lineOf = (v, offMin = 480) => `${isoIn(v.fundingTime, offMin)}, ${v.fundingTime}, ${v.fundingRate}, ${v.markPrice}, ${v.rateType}`

//filesOf, 對照之月檔: 依偏移之月分組 { tag: 內容 }
let filesOf = (vs, offMin = 480) => {
    let m = {}
    for (let v of vs) {
        let tag = `${isoIn(v.fundingTime, offMin).slice(0, 7).replace('-', '')}01000000`
        m[tag] = m[tag] || []
        m[tag].push(lineOf(v, offMin))
    }
    let r = {}
    for (let k of Object.keys(m).sort()) {
        r[k] = m[k].join('\n')
    }
    return r
}

//readDir, 資料夾內之檔(名稱 -> 內容)
let readDir = (fd) => {
    let r = {}
    if (!fs.existsSync(fd)) {
        return r
    }
    for (let n of fs.readdirSync(fd).sort()) {
        r[n.replace(/\.csv$/, '')] = fs.readFileSync(path.join(fd, n), 'utf8')
    }
    return r
}

let fdOf = (fdData) => path.resolve(fdData, 'BTC', 'funding', FUNDING_FOLDER)

//假交易所: 資金費率(/fapi/v1/fundingRate)依查詢之起訖(含)與limit回應 SERIES 中時刻不晚於「現在」者(同毫秒者一般在前); K線(/api/v3/klines)依週期回應各根; script 依序覆寫回應({ pass } 為照常, { hold } 扣住由測試放行)
let script = []
let reqs = []
let waits = []
let held = []
let onReq = null
let sleepReal = timers.sleep
let server = null
let port = 0
let ep = () => `http://127.0.0.1:${port}/fapi/v1/fundingRate`

//arrive, 等第 n 個請求到達伺服器(事件同步)
let arrive = (n) => new Promise((resolve) => {
    if (reqs.length >= n) {
        resolve()
        return
    }
    onReq = () => {
        if (reqs.length >= n) {
            onReq = null
            resolve()
        }
    }
})

//quiet, 執行並擷取console.log
let logs = []
let quiet = async (f) => {
    let log = console.log
    console.log = (...a) => {
        logs.push(a.map((v) => (typeof v === 'string' ? v : v instanceof Error ? v.message : JSON.stringify(v))).join(' '))
    }
    try {
        return await f()
    }
    finally {
        console.log = log
    }
}


describe('api-funding', function() {

    before(async function() {
        timers.sleep = async (ms) => {
            waits.push(ms)
            setNow(Date.now() + ms)
        }
        server = http.createServer((req, res) => {
            let u = new URL(req.url, 'http://127.0.0.1')
            let num = (k) => Number(u.searchParams.get(k))
            if (u.pathname === '/api/v3/klines') {
                let step = { '8h': 8 * H, '1h': H }[u.searchParams.get('interval')]
                let rows = []
                for (let o = Math.ceil(num('startTime') / step) * step; o <= num('endTime') && o <= Date.now() && rows.length < num('limit'); o += step) {
                    rows.push([o, '1', '2', '0', '1', '3', o + step - 1, '4', 5, '6', '7', '0'])
                }
                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify(rows))
                return
            }
            let q = {
                keys: [...u.searchParams.keys()],
                symbol: u.searchParams.get('symbol'),
                startTime: num('startTime'),
                endTime: num('endTime'),
                limit: num('limit'),
                at: Date.now(),
            }
            reqs.push(q)
            let s = script.length > 0 ? script.shift() : { pass: true }
            let normal = () => {
                let now = Date.now()
                let rows = q.symbol !== 'TESTUSDT' ? [] : SERIES.filter((v) => v.fundingTime >= q.startTime && v.fundingTime <= q.endTime && v.fundingTime <= now).slice(0, q.limit)
                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify(rows))
            }
            if (s.hold) {
                held.push(normal) //扣住, 由測試放行
            }
            else if (!s.pass) {
                let body = typeof s.body === 'string' ? s.body : JSON.stringify(s.body)
                res.writeHead(s.status, { 'Content-Type': typeof s.body === 'string' ? 'text/html' : 'application/json', ...(s.headers || {}) })
                res.end(body)
            }
            else {
                normal()
            }
            if (onReq) {
                onReq(q)
            }
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
        port = server.address().port
        fs.rmSync(fdRoot, { recursive: true, force: true })
        install(ft(999) + H)
    })

    beforeEach(function() {
        script = []
        reqs = []
        waits = []
        logs = []
        held = []
        onReq = null
        fundingPace.last = null
        setNow(ft(999) + H)
    })

    afterEach(function() {
        //案例中途失敗時放行仍扣住之回應, 免得未完成之呼叫於伺服器關閉後重試而干擾其他測試檔
        for (let f of held) {
            f()
        }
        held = []
    })

    after(async function() {
        uninstall()
        timers.sleep = sleepReal
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    it('F1 分頁: 每頁送 symbol、startTime、endTime、limit; 下一頁自前頁末筆之時刻(含)且已取得者略過; 不足limit即取完; timeEnd含該秒; 同一毫秒之特別資金費率跨頁不遺漏', async function() {
        //W17: 分頁取完、起訖、回傳之各筆
        assert.ok(ft(25) % 1000 > 0 && ft(3) % 1000 > 0, '前提: 端點之筆晚於整秒')
        //limit 7: 第1頁為第3~9筆(第9筆之特別資金費率同一毫秒, 落於第2頁)
        assert.deepStrictEqual(between(ft(3), ft(9)).length, 8, '前提: 第9筆有同毫秒之特別')
        let r = await downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-09T08:00:00', { timeZone: 'UTC', limit: 7 })
        let exp = between(Date.parse('2020-01-02T00:00:00Z'), Date.parse('2020-01-09T08:00:00Z') + 999)
        assert.deepStrictEqual([exp.length, exp[exp.length - 1].fundingTime], [24, ft(25)], '前提: 末筆晚於 timeEnd 之整秒')
        assert.deepStrictEqual(r, recs(exp, 0))
        let e = Date.parse('2020-01-09T08:00:00Z') + 999
        let k = ['symbol', 'startTime', 'endTime', 'limit']
        assert.deepStrictEqual(reqs.map(({ at, ...q }) => q), [
            { keys: k, symbol: 'TESTUSDT', startTime: Date.parse('2020-01-02T00:00:00Z'), endTime: e, limit: 7 },
            { keys: k, symbol: 'TESTUSDT', startTime: ft(9), endTime: e, limit: 7 },
            { keys: k, symbol: 'TESTUSDT', startTime: ft(14), endTime: e, limit: 7 },
            { keys: k, symbol: 'TESTUSDT', startTime: ft(20), endTime: e, limit: 7 },
        ])
        //W18: 換頁前與前一次請求結束相隔 timeRequestGap(預設 3500)
        assert.deepStrictEqual(waits, [3500, 3500, 3500])
        assert.deepStrictEqual(reqs.map((q, i) => (i === 0 ? 0 : q.at - reqs[i - 1].at)), [0, 3500, 3500, 3500])
        //台北: 同一區間(台北之時間字串), 一頁取完
        reqs = []
        r = await WDwdataBinance().downloadFunding(ep(), 'TESTUSDT', '2020-01-02T08:00:00', '2020-01-09T16:00:00', { timeZone: 'Asia/Taipei' })
        assert.deepStrictEqual(r, recs(exp, 480))
        assert.deepStrictEqual(reqs.map((q) => [q.startTime, q.endTime, q.limit]), [[Date.parse('2020-01-02T00:00:00Z'), e, 1000]])
        //固定偏移字串之時區(+05:30)
        reqs = []
        r = await downloadFunding(ep(), 'TESTUSDT', '2020-01-02T05:30:00', '2020-01-09T13:30:00', { timeZone: '+05:30' })
        assert.deepStrictEqual(r, recs(exp, 330))
    })

    it('F2 分頁之邊界: 恰1000筆之頁再請求一頁; 下一頁為空陣列即取完; 整頁皆已取得(limit 2遇同毫秒兩筆)改自末筆+1; 末筆恰為終點; 區間內無資料時為空陣列(非undefined)', async function() {
        //W17: 末頁不足上限即取完(含空頁); 無無窮迴圈
        let n = SERIES.length
        let all = await downloadFunding(ep(), 'TESTUSDT', '2019-12-31T00:00:00', '2020-12-31T23:59:59', { timeZone: 'UTC' })
        assert.deepStrictEqual(all, recs(SERIES, 0))
        assert.strictEqual(n, 1004, '前提: 逾1000筆')
        assert.deepStrictEqual(reqs.map((q) => [q.startTime, q.limit]), [[Date.parse('2019-12-31T00:00:00Z'), 1000], [SERIES[999].fundingTime, 1000]])
        //恰1000筆之區間: 第1頁滿頁, 第2頁只回末筆(已取得)即取完
        reqs = []
        let r = await downloadFunding(ep(), 'TESTUSDT', '2019-12-31T00:00:00', isoIn(SERIES[999].fundingTime, 0), { timeZone: 'UTC' })
        assert.deepStrictEqual(r, recs(SERIES.slice(0, 1000), 0))
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [Date.parse('2019-12-31T00:00:00Z'), SERIES[999].fundingTime])
        //下一頁為空陣列即取完
        reqs = []
        script = [{ pass: true }, { status: 200, body: [] }]
        let p = await downloadFunding(ep(), 'TESTUSDT', '2020-01-01T00:00:00', '2020-01-09T08:00:00', { timeZone: 'UTC', limit: 3 })
        assert.deepStrictEqual(p, recs(SERIES.slice(0, 3), 0))
        assert.strictEqual(reqs.length, 2)
        //limit 2: 第9筆與其特別同毫秒, 整頁皆已取得時改自末筆+1
        reqs = []
        r = await downloadFunding(ep(), 'TESTUSDT', isoIn(ft(9), 0), isoIn(ft(11), 0), { timeZone: 'UTC', limit: 2 })
        assert.deepStrictEqual(r, recs(between(ft(9), ft(11)), 0))
        assert.deepStrictEqual(r.map((v) => v.rateType), ['Regular', 'Special', 'Regular', 'Regular'])
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [Date.parse(`${isoIn(ft(9), 0)}Z`), ft(9), ft(9) + 1, ft(11)])
        //末筆恰為終點(毫秒相等)之滿頁: 含端點再請求一次後取完
        let fo = { retryTimes: 0, timeRetry: 0, timeRetryMax: 0, timeRequest: 5000 }
        let fu = { limit: 2, timeRequestGap: 0 }
        reqs = []
        let d = await fetchFundingRows(ep(), 'TESTUSDT', ft(13), ft(14), fo, fu)
        assert.deepStrictEqual([d.rows, d.complete, d.pages], [between(ft(13), ft(14)), true, 2])
        assert.deepStrictEqual(reqs.map((q) => [q.startTime, q.endTime]), [[ft(13), ft(14)], [ft(14), ft(14)]])
        //滿頁皆已取得而末筆即終點: 改自末筆+1即超過終點, 結束
        reqs = []
        d = await fetchFundingRows(ep(), 'TESTUSDT', ft(9), ft(9), fo, fu)
        assert.deepStrictEqual([d.rows, d.complete, d.pages], [between(ft(9), ft(9)), true, 2])
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [ft(9), ft(9)])
        //無資料
        reqs = []
        r = await downloadFunding(ep(), 'TESTUSDT', '2019-06-01T00:00:00', '2019-06-30T23:59:59', { timeZone: 'UTC' })
        assert.deepStrictEqual(r, [])
        assert.strictEqual(reqs.length, 1)
    })

    it('F2b 特別資金費率: 晚3毫秒、晚1秒、同一毫秒者皆保留, 依時刻排列', async function() {
        //W17: 一般與特別之資金費率各一筆皆取得
        let r = await downloadFunding(ep(), 'TESTUSDT', isoIn(ft(199), 0), isoIn(ft(601), 0), { timeZone: 'UTC' })
        assert.deepStrictEqual(r, recs(between(Date.parse(`${isoIn(ft(199), 0)}Z`), ft(601) + 999), 0))
        assert.deepStrictEqual(r.filter((v) => v.rateType === 'Special').map((v) => v.timeMs), [ft(200) + 3, ft(400), ft(600) + 1000])
        //timeEnd 之秒不含晚1秒之特別
        let q = await downloadFunding(ep(), 'TESTUSDT', isoIn(ft(600), 0), isoIn(ft(600), 0), { timeZone: 'UTC' })
        assert.deepStrictEqual(q.map((v) => v.rateType), ['Regular'])
    })

    it('F3 頻率: 行程內相鄰兩次呼叫亦相隔 timeRequestGap(自前次請求結束起算); 已過者不等; 時鐘倒退時至多等 gap; 0為不等; 數字字串轉數值, 無效改用預設', async function() {
        //W18
        let one = (opt) => downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T23:59:59', { timeZone: 'UTC', ...opt })
        await one({})
        assert.deepStrictEqual(waits, [], '首次不等')
        await one({})
        assert.deepStrictEqual(waits, [3500], '相鄰之呼叫')
        setNow(Date.now() + 2000)
        await one({})
        assert.deepStrictEqual(waits, [3500, 1500], '已過2000毫秒者等其差')
        setNow(Date.now() + 3500)
        await one({})
        assert.deepStrictEqual(waits, [3500, 1500], '已過gap者不等')
        setNow(Date.now() - 10000)
        await one({})
        assert.deepStrictEqual(waits, [3500, 1500, 3500], '時鐘倒退至多等gap')
        waits = []
        await one({ timeRequestGap: 0 })
        assert.deepStrictEqual(waits, [])
        setNow(Date.now() - 5000)
        await one({ timeRequestGap: 0 })
        assert.deepStrictEqual(waits, [], '0為不等(時鐘倒退亦然)')
        await one({ timeRequestGap: '700' })
        assert.deepStrictEqual(waits, [700])
        await one({ timeRequestGap: -1, limit: 'x' })
        assert.deepStrictEqual(waits, [700, 3500])
        assert.strictEqual(reqs[reqs.length - 1].limit, 1000)
    })

    it('F3b 資金費率之頁不另於2xx後等100毫秒(K線之頻率節制不套用; 間隔只依 timeRequestGap)', async function() {
        //W18: 頻率節制只經 timeRequestGap
        let st = globalThis.setTimeout
        let ms = []
        globalThis.setTimeout = (fn, tt, ...a) => {
            ms.push(tt)
            return st(fn, tt, ...a)
        }
        let r = null
        try {
            r = await downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-09T08:00:00', { timeZone: 'UTC', limit: 7 })
        }
        finally {
            globalThis.setTimeout = st
        }
        assert.strictEqual(r.length, 24)
        assert.strictEqual(ms.filter((v) => v === 100).length, 0)
        assert.deepStrictEqual(waits, [3500, 3500, 3500])
    })

    it('F3c 重試之請求亦受間隔節制: 重試等待後再補足至與前次請求結束相隔 timeRequestGap', async function() {
        //W18: 每次請求(含重試)與前次結束至少相隔 gap
        script = [{ status: 500, body: 'a' }, { status: 502, body: 'b' }]
        let r = await downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T23:59:59', { timeZone: 'UTC' })
        assert.strictEqual(r.length, 3)
        //重試等 1000、3000 毫秒, 各再補足至 3500
        assert.deepStrictEqual(waits, [1000, 2500, 3000, 500])
        assert.deepStrictEqual(reqs.map((q, i) => (i === 0 ? 0 : q.at - reqs[i - 1].at)), [0, 3500, 3500])
    })

    it('F3d 同時進行之呼叫: 請求排隊逐一送出(前一請求未完成前不送出下一個), 送出相隔 timeRequestGap', async function() {
        //W18: 行程內之請求排隊逐一送出
        script = [{ hold: true }]
        let one = () => downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T23:59:59', { timeZone: 'UTC' })
        let pa = one()
        let pb = one()
        let pc = one()
        await arrive(1)
        //否定斷言之觀察窗: 第一個請求被扣住期間不得有第二個請求
        await new Promise((resolve) => setTimeout(resolve, 300))
        assert.strictEqual(reqs.length, 1)
        held.shift()()
        let rs = await Promise.all([pa, pb, pc])
        assert.deepStrictEqual(rs.map((v) => v.length), [3, 3, 3])
        assert.deepStrictEqual(reqs.map((q, i) => (i === 0 ? 0 : q.at - reqs[i - 1].at)), [0, 3500, 3500])
        assert.deepStrictEqual(waits, [3500, 3500])
    })

    it('F3e timeRequestGap 為0不排隊: 前一請求未完成時下一個呼叫之請求照常送出', async function() {
        //W18: 0為不節制
        script = [{ hold: true }]
        let one = () => downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T23:59:59', { timeZone: 'UTC', timeRequestGap: 0 })
        let pa = one()
        await arrive(1)
        let pb = one()
        await arrive(2)
        let b = await pb
        assert.strictEqual(b.length, 3)
        held.shift()()
        assert.strictEqual((await pa).length, 3)
        assert.deepStrictEqual(waits, [])
    })

    it('F4 重試: 某頁5xx後成功則照常取完; 用盡重試則回undefined並印失敗之頁, 不再送後續之頁', async function() {
        //W17: 各頁沿用 requestRows 之重試與分類
        script = [{ pass: true }, { status: 500, body: 'e1' }]
        let r = await downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-09T08:00:00', { timeZone: 'UTC', limit: 7 })
        assert.deepStrictEqual(r, recs(between(ft(3), ft(25)), 0))
        assert.deepStrictEqual(waits, [3500, 1000, 2500, 3500, 3500])
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [Date.parse('2020-01-02T00:00:00Z'), ft(9), ft(9), ft(14), ft(20)])
        reqs = []
        waits = []
        fundingPace.last = null
        script = [{ pass: true }, { status: 500, body: 'a' }, { status: 502, body: 'b' }, { status: 503, body: 'c' }, { status: 500, body: { code: -1001 } }]
        r = await quiet(() => downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-09T08:00:00', { timeZone: 'UTC', limit: 7 }))
        assert.strictEqual(r, undefined)
        assert.strictEqual(reqs.length, 5)
        assert.deepStrictEqual(waits, [3500, 1000, 2500, 3000, 500, 9000])
        assert.deepStrictEqual(logs, ['can not get funding-data for symbol[TESTUSDT] kind[httpError] status[500] code[-1001] attempts[4] page[2]'])
    })

    it('F5 HTTP 200 而回應不合格(錯誤物件、HTML、K線之形狀、遞減、超出起訖、欄位型別、多於limit、同時刻同種類)皆重試並各印一行; 用盡則回undefined', async function() {
        //W17: 不合格之2xx回應分類為 invalidResponse 而重試
        let p1 = REG.slice(3, 10)
        let bads = [
            ['錯誤物件', { status: 'ERROR', type: 'GENERAL', code: '99099990', errorData: 'illegal params.' }],
            ['HTML', '<html>challenge</html>'],
            ['K線之形狀', [[ft(3), '1', '2', '0', '1', '3', ft(3) + 1, '4', 5, '6', '7', '0']]],
            ['遞減', [p1[1], p1[0], ...p1.slice(2)]],
            ['早於startTime', [REG[2], ...p1.slice(0, 6)]],
            ['費率為數值', [{ ...p1[0], fundingRate: 0.0001 }, ...p1.slice(1)]],
            ['標記價格非數字', [{ ...p1[0], markPrice: 'x' }, ...p1.slice(1)]],
            ['多於limit', REG.slice(3, 11)],
            ['同時刻同種類', [p1[0], { ...p1[0] }, ...p1.slice(1, 6)]],
        ]
        for (let [k, body] of bads) {
            reqs = []
            waits = []
            logs = []
            fundingPace.last = null
            script = [{ status: 200, body }]
            let r = await quiet(() => downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-09T08:00:00', { timeZone: 'UTC', limit: 7 }))
            assert.deepStrictEqual(r, recs(between(ft(3), ft(25)), 0), k)
            assert.deepStrictEqual(waits, [1000, 2500, 3500, 3500, 3500], k)
            assert.deepStrictEqual(logs, ['invalid funding response for symbol[TESTUSDT]'], k)
        }
        reqs = []
        logs = []
        script = [0, 1, 2, 3].map(() => ({ status: 200, body: { status: 'ERROR' } }))
        let r = await quiet(() => downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-09T08:00:00', { timeZone: 'UTC', limit: 7 }))
        assert.strictEqual(r, undefined)
        assert.strictEqual(reqs.length, 4)
        assert.deepStrictEqual(logs, [
            'invalid funding response for symbol[TESTUSDT]',
            'invalid funding response for symbol[TESTUSDT]',
            'invalid funding response for symbol[TESTUSDT]',
            'invalid funding response for symbol[TESTUSDT]',
            'can not get funding-data for symbol[TESTUSDT] kind[invalidResponse] status[200] code[null] attempts[4] page[1]',
        ])
    })

    it('F6 停止: 418 不重試; 429 之 Retry-After 超過上限不重試; 403 用盡重試; 皆不再送後續之頁; useShowLog 印重試與結果', async function() {
        //W17: 418、429、403 即停止本次之後續請求
        let run = (opt = {}) => {
            fundingPace.last = null
            return quiet(() => downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-09T08:00:00', { timeZone: 'UTC', limit: 7, ...opt }))
        }
        script = [{ pass: true }, { status: 418, body: { code: -1003 } }]
        assert.strictEqual(await run(), undefined)
        assert.deepStrictEqual([reqs.length, waits], [2, [3500]])
        assert.deepStrictEqual(logs, ['can not get funding-data for symbol[TESTUSDT] kind[banned] status[418] code[-1003] attempts[1] page[2]'])
        reqs = []
        waits = []
        script = [{ pass: true }, { status: 429, body: { code: -1003 }, headers: { 'Retry-After': '61' } }]
        assert.strictEqual(await run(), undefined)
        assert.deepStrictEqual([reqs.length, waits], [2, [3500]])
        reqs = []
        waits = []
        logs = []
        script = [{ pass: true }, ...[0, 1, 2, 3].map(() => ({ status: 403, body: '<html>waf</html>' }))]
        assert.strictEqual(await run({ useShowLog: true }), undefined)
        assert.deepStrictEqual([reqs.length, waits], [5, [3500, 1000, 2500, 3000, 500, 9000]])
        assert.deepStrictEqual(logs, [
            'get funding-data for symbol[TESTUSDT] retry 1/3 after 1000ms, kind[blocked] status[403]',
            'get funding-data for symbol[TESTUSDT] retry 2/3 after 3000ms, kind[blocked] status[403]',
            'get funding-data for symbol[TESTUSDT] retry 3/3 after 9000ms, kind[blocked] status[403]',
            'can not get funding-data for symbol[TESTUSDT] kind[blocked] status[403] code[null] attempts[4] page[2]',
            'get funding-data for symbol[TESTUSDT] pages[2] n[7] incomplete',
        ])
    })

    it('F7 downloadFunding 之引數: 一般參數、opt與timeZone無效皆reject(非同步拋)固定訊息(不帶值)且不連網; 起點小於1者以1送出', async function() {
        //W22: 一般參數無效即reject(K2、§5.1); timeZone決定資料口徑, 無效即reject; opt本身無效(V4); 檢測先於任何連網
        let s0 = '2020-01-01T00:00:00'
        let e0 = '2020-01-02T00:00:00'
        let call = (a, opt) => () => downloadFunding(a.endpoint, a.symbol, a.timeStart, a.timeEnd, opt)
        let ok = () => ({ endpoint: ep(), symbol: 'TESTUSDT', timeStart: s0, timeEnd: e0 })
        let mEp = 'invalid endpoint: must be an http or https URL'
        let mSym = 'invalid symbol: must be a non-empty string'
        let mT = (n) => `invalid ${n}: must be a time string YYYY-MM-DDTHH:mm:ss not earlier than 1970-01-01T00:00:00Z`
        let cases = []
        for (let v of [undefined, null, '', 5, 'fapi.binance.com/fapi/v1/fundingRate', '/fapi/v1/fundingRate', 'ftp://SECRET@127.0.0.1/x', 'file:///SECRET', ['http://x'], new String('http://x')]) { //eslint-disable-line no-new-wrappers
            cases.push([{ ...ok(), endpoint: v }, undefined, mEp])
        }
        for (let v of [undefined, null, '', 5, {}, new String('BTCUSDT')]) { //eslint-disable-line no-new-wrappers
            cases.push([{ ...ok(), symbol: v }, undefined, mSym])
        }
        for (let v of [undefined, null, '', 1577836800000, '2020-01-01', '2020-01-01 00:00:00', '2020-01-01T00:00:00.000', '2020-02-30T00:00:00', '2020-13-01T00:00:00', '2020-01-01T24:00:00', '0099-12-31T23:59:59', '0075-06-15T00:00:00', '0100-01-01T00:00:00', '1969-12-31T23:59:59', new Date(0), 'SECRET']) {
            cases.push([{ ...ok(), timeStart: v }, undefined, mT('timeStart')])
            cases.push([{ ...ok(), timeEnd: v }, undefined, mT('timeEnd')])
        }
        //時間下限1970-01-01T00:00:00Z: 依timeZone換算為負值者拒(未給為Asia/Taipei); 西偏時區之1969-12-31T23:00換算為正值, 仍依文字之年份拒
        for (let [v, opt] of [['1970-01-01T00:00:00', undefined], ['1970-01-01T07:59:59', undefined], ['1970-01-01T00:00:00', { timeZone: '+08:00' }], ['1969-12-31T23:00:00', { timeZone: 'Etc/GMT+5' }]]) {
            cases.push([{ ...ok(), timeStart: v }, opt, mT('timeStart')])
            cases.push([{ ...ok(), timeStart: '2020-01-01T00:00:00', timeEnd: v }, opt, mT('timeEnd')])
        }
        //起訖皆早於下限: 先報timeStart
        cases.push([{ ...ok(), timeStart: '1970-01-01T00:00:00', timeEnd: '1970-01-01T01:00:00' }, undefined, mT('timeStart')])
        cases.push([{ ...ok(), timeStart: e0, timeEnd: '2020-01-01T23:59:59' }, undefined, 'invalid timeEnd: must not be earlier than timeStart'])
        for (let v of [[], 'UTC', 5, true, new Map()]) {
            cases.push([ok(), v, 'invalid opt: must be a readable object'])
        }
        for (let v of ['', 8, false, {}]) {
            cases.push([ok(), { timeZone: v }, 'invalid opt.timeZone: must be a non-empty string'])
        }
        cases.push([ok(), { timeZone: 'SECRET/Zone' }, 'invalid opt.timeZone: must be an IANA time zone name on this runtime, e.g. \'Etc/GMT-8\''])
        for (let i = 0; i < cases.length; i++) {
            let [a, opt, m] = cases[i]
            let p = null
            assert.doesNotThrow(() => {
                p = call(a, opt)()
            }, `第${i}案不得同步拋`)
            await assert.rejects(p, (err) => {
                assert.strictEqual(err.message, m, `第${i}案`)
                return true
            })
        }
        await assert.rejects(downloadFunding(ep(), 'TESTUSDT', s0, e0, { timeZone: '+00:15' }), /^Error: invalid opt\.timeZone: must be (zero or a UTC offset of at least 30 minutes|an IANA time zone name on this runtime)/)
        assert.strictEqual(reqs.length, 0)
        //opt 為 null 或未給鍵皆合法; 同一秒之起訖為合法(含該秒)
        let r = await downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T00:00:00', null)
        assert.deepStrictEqual(r, [recOf(REG[2], 480)], '台北(預設)之該秒為第2筆')
        r = await downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T00:00:00', { timeZone: null })
        assert.deepStrictEqual(r, [recOf(REG[2], 480)])
        r = await downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T00:00:00', { timeZone: 'UTC' })
        assert.deepStrictEqual(r, [recOf(REG[3], 0)])
        reqs = []
        r = await downloadFunding(ep(), 'TESTUSDT', '1970-01-01T00:00:00', '1970-01-02T00:00:00', { timeZone: 'UTC' })
        assert.deepStrictEqual(r, [])
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [1])
        //恰為下限: 台北之1970-01-01T08:00:00即毫秒0, 照常(交易所把startTime 0當未給, 以1送出)
        reqs = []
        r = await downloadFunding(ep(), 'TESTUSDT', '1970-01-01T08:00:00', '1970-01-01T08:00:00')
        assert.deepStrictEqual([r, reqs.map((q) => [q.startTime, q.endTime])], [[], [[1, 999]]])
    })

    it('F7c 端點格式不正(前置空白、缺//、三個/、路徑含空白、尾端換行)者各函數皆拒而不請求; 正常寫法(大寫協定、帳密、查詢字串)照送', async function() {
        //W22: 端點須為完整之http或https網址, 建構URL時會被改寫之寫法不收
        let msg = 'invalid endpoint: must be an http or https URL'
        let fdData = path.join(fdRoot, 'f7c')
        for (let v of [` http://127.0.0.1:${port}/fapi/v1/fundingRate`, `http:127.0.0.1:${port}/fapi/v1/fundingRate`, `http:///127.0.0.1:${port}/fapi/v1/fundingRate`, `http://127.0.0.1:${port}/x y`, `http://127.0.0.1:${port}/fapi/v1/fundingRate\n`]) {
            await assert.rejects(downloadFunding(v, 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T00:00:00', {}), (e) => e.message === msg, JSON.stringify(v))
            await assert.rejects(saveFunding('BTC', 'funding', v, 'TESTUSDT', { fdData }), (e) => e.message === msg, JSON.stringify(v))
            assert.throws(() => syncFunding('BTC', 'funding', v, 'TESTUSDT', { fdData }), (e) => e.message === msg, JSON.stringify(v))
        }
        assert.deepStrictEqual([reqs.length, fs.existsSync(fdData)], [0, false])
        let goods = [ep(), `HTTP://127.0.0.1:${port}/fapi/v1/fundingRate`, `http://user:pw@127.0.0.1:${port}/fapi/v1/fundingRate`, `${ep()}?a=1#frag`]
        for (let v of goods) {
            assert.deepStrictEqual(await downloadFunding(v, 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T00:00:00', {}), [recOf(REG[2], 480)], v)
        }
        assert.strictEqual(reqs.length, goods.length)
    })

    it('F7b 執行參數無效改用預設而不reject; opt.debug 時警告(不含傳入之值); 網址中之帳密與權杖不出現於任何log與拒絕值', async function() {
        //W22: K3與opt.debug; 診斷輸出與遮罩: 不回顯網址中之秘密值
        getOptReader.resetWarned()
        let warns = []
        let r = await downloadFunding(ep(), 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T23:59:59', { timeZone: 'UTC', limit: 'SECRET-L', retryTimes: -5, debug: true, funLog: (m) => warns.push(m) })
        assert.strictEqual(r.length, 3)
        assert.deepStrictEqual(reqs.map((q) => q.limit), [1000])
        assert.deepStrictEqual(warns, [
            '[w-dwdata-binance downloadFunding] invalid opt.retryTimes: must be an integer from 0 to 4294967295, using default 3',
            '[w-dwdata-binance downloadFunding] invalid opt.limit: must be an integer from 2 to 1000, using default 1000',
        ])
        getOptReader.resetWarned()
        //秘密值: 帳密與查詢參數之權杖
        let secret = `http://user:SECRET-PW@127.0.0.1:${port}/fapi/v1/fundingRate?token=SECRET-TK`
        script = [{ status: 500, body: { code: -1 } }, { status: 200, body: 'x' }, { status: 400, body: { code: -1121 } }]
        let res = await quiet(() => downloadFunding(secret, 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T23:59:59', { useShowLog: true }))
        assert.strictEqual(res, undefined)
        //連不到之埠(連線層失敗)
        let srv = http.createServer()
        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
        let dead = srv.address().port
        await new Promise((resolve) => srv.close(resolve))
        let res2 = await quiet(() => downloadFunding(`http://user:SECRET-PW@127.0.0.1:${dead}/x?token=SECRET-TK`, 'TESTUSDT', '2020-01-02T00:00:00', '2020-01-02T23:59:59', { useShowLog: true, retryTimes: 1 }))
        assert.strictEqual(res2, undefined)
        assert.ok(logs.length >= 5, '前提: 有印出訊息')
        assert.deepStrictEqual(logs.filter((v) => /SECRET|127\.0\.0\.1/.test(v)), [])
    })

    it('F8 saveFunding 首次: 自 dayStart(依時區之00:00)分頁取至現在, 依台北之月寫入月檔(各列為原字串), 資料夾為 <type>/fundingRate(不與K線共用)', async function() {
        //W19: 落檔之格式與資料夾
        setNow(ft(400) + 30 * 60000)
        let fdData = path.join(fdRoot, 'f8')
        let kline = path.join(fdData, 'BTC', 'funding', '4hr')
        fs.mkdirSync(kline, { recursive: true })
        fs.writeFileSync(path.join(kline, '20200101000000.csv'), 'k', 'utf8')
        let saved = upTo(ft(400))
        let startNow = Date.now()
        let r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, limit: 100 })
        let fd = fdOf(fdData)
        let exp = filesOf(saved)
        assert.deepStrictEqual(Object.keys(exp), ['20200101000000', '20200201000000'], '前提: 跨台北之兩個月')
        assert.deepStrictEqual(readDir(fd), exp)
        assert.deepStrictEqual(readDir(kline), { 20200101000000: 'k' }, 'K線之資料夾不動')
        let nJan = exp['20200101000000'].split('\n').length
        assert.deepStrictEqual(r, {
            fd,
            timeFrom: '2020-01-01T00:00:00',
            timeLast: isoIn(ft(400), 480),
            added: saved.length,
            segments: [{ tag: '20200101000000', n: nJan, added: nJan }, { tag: '20200201000000', n: saved.length - nJan, added: saved.length - nJan }],
            complete: true,
        })
        assert.deepStrictEqual(reqs.map((q) => [q.startTime, q.endTime, q.limit]), [
            [Date.parse('2019-12-31T16:00:00Z'), startNow, 100],
            [saved[99].fundingTime, startNow, 100],
            [saved[198].fundingTime, startNow, 100],
            [saved[297].fundingTime, startNow, 100],
            [saved[396].fundingTime, startNow, 100],
        ])
        //W20: readFunding 與 downloadFunding 之同一區間逐筆相同
        let dl = await downloadFunding(ep(), 'TESTUSDT', '2020-01-01T00:00:00', isoIn(ft(400), 480), {})
        assert.deepStrictEqual(readFunding(fdData, 'BTC', 'funding'), dl)
        assert.deepStrictEqual(dl, recs(saved, 480))
    })

    it('F9 續抓: 自已存之末筆時刻(含)請求, 已存者略過、新筆併入該月不重複; 無新筆時不寫檔(修改時間不變); 跨月之新筆寫入新月檔', async function() {
        //W19: 與已存者銜接、不重複、不遺漏; 有變動才寫
        let fdData = path.join(fdRoot, 'f9')
        let fd = fdOf(fdData)
        setNow(ft(400) + 30 * 60000)
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual(upTo(ft(400)).slice(-2).map((v) => [v.fundingTime, v.rateType]), [[ft(400), 'Regular'], [ft(400), 'Special']], '前提: 末兩筆同毫秒')
        let mJan = fs.statSync(path.join(fd, '20200101000000.csv')).mtimeMs
        reqs = []
        setNow(ft(450) + 10 * 60000)
        let r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [ft(400)])
        assert.deepStrictEqual(readDir(fd), filesOf(upTo(ft(450))))
        let nFeb = filesOf(upTo(ft(450)))['20200201000000'].split('\n').length
        assert.deepStrictEqual([r.timeFrom, r.timeLast, r.added, r.segments, r.complete], [isoIn(ft(400), 480), isoIn(ft(450), 480), 50, [{ tag: '20200201000000', n: nFeb, added: 50 }], true])
        assert.strictEqual(fs.statSync(path.join(fd, '20200101000000.csv')).mtimeMs, mJan, '未變動之月不寫')
        //無新筆
        let past = new Date(Date.parse('2021-01-01T00:00:00Z'))
        fs.utimesSync(path.join(fd, '20200201000000.csv'), past, past)
        reqs = []
        r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [ft(450)])
        assert.deepStrictEqual([r.timeFrom, r.timeLast, r.added, r.segments, r.complete], [isoIn(ft(450), 480), isoIn(ft(450), 480), 0, [], true])
        assert.strictEqual(fs.statSync(path.join(fd, '20200201000000.csv')).mtimeMs, past.getTime())
        //前進至3月: 新月檔
        setNow(ft(999) + H)
        r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual(readDir(fd), filesOf(SERIES))
        assert.deepStrictEqual(r.segments.map((v) => v.tag), ['20200201000000', '20200301000000'])
    })

    it('F9b 續抓時同一毫秒之特別資金費率於一般者之後才出現, 仍補入且不重複', async function() {
        //W19: 自已存之末筆時刻(含)起, 依時刻與費率種類去重
        let fdData = path.join(fdRoot, 'f9b')
        let fd = fdOf(fdData)
        setNow(ft(10) + H)
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        let late = { symbol: 'TESTUSDT', fundingTime: ft(10), fundingRate: '-0.00055555', markPrice: '1.5', rateType: 'Special' }
        script = [{ status: 200, body: [REG[10], late] }]
        reqs = []
        let r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual([r.added, r.complete, r.segments.map((v) => v.added)], [1, true, [1]])
        assert.deepStrictEqual(readDir(fd), filesOf([...upTo(ft(10)), late]))
        assert.deepStrictEqual(readFunding(fdData, 'BTC', 'funding').slice(-2), [recOf(REG[10], 480), recOf(late, 480)])
    })

    it('F9c 起點恰為現在(末筆時刻等於現在)仍請求(終點含端點); 起點晚於現在(dayStart在未來)不請求', async function() {
        //W19: 自起點請求至現在(含端點)
        let fdData = path.join(fdRoot, 'f9c')
        setNow(ft(10))
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        reqs = []
        let r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual(reqs.map((q) => [q.startTime, q.endTime]), [[ft(10), ft(10)]])
        assert.deepStrictEqual([r.added, r.complete], [0, true])
        reqs = []
        r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'f9c2'), dayStart: '2021-01-01' })
        assert.deepStrictEqual([reqs.length, r.added, r.complete, r.timeLast, r.segments], [0, 0, true, undefined, []])
        assert.deepStrictEqual(fs.readdirSync(fdOf(path.join(fdRoot, 'f9c2'))), [])
    })

    it('F9d 併入時既有各列原樣保留(含他種但合格之寫法: CRLF、欄間無空白), 只附加新筆', async function() {
        //W19: 該月既有各列在前且原樣, 只加既有者所無之筆
        let fdData = path.join(fdRoot, 'f9d')
        let fd = fdOf(fdData)
        fs.mkdirSync(fd, { recursive: true })
        let old = REG.slice(0, 4).map((v) => lineOf(v).split(', ').join(','))
        fs.writeFileSync(path.join(fd, '20200101000000.csv'), `${old.join('\r\n')}\r\n`, 'utf8')
        setNow(ft(6) + H)
        let r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual([r.added, r.complete], [3, true])
        assert.strictEqual(readDir(fd)['20200101000000'], [...old, ...REG.slice(4, 7).map((v) => lineOf(v))].join('\n'))
    })

    it('F10 中途失敗:已取得之頁照存(自起點連續), complete為false並列failed; 下次自新的末筆續抓, 結果同一次取完', async function() {
        //W19: 任一頁失敗時已取得之各頁照存, 不重複、不遺漏
        let fdData = path.join(fdRoot, 'f10')
        let fd = fdOf(fdData)
        setNow(ft(400) + 30 * 60000)
        script = [{ pass: true }, ...[0, 1, 2, 3].map(() => ({ status: 500, body: 'x' }))]
        let startNow = Date.now()
        let r = await quiet(() => saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, limit: 100 }))
        let first = upTo(ft(400)).slice(0, 100)
        let lastMs = first[99].fundingTime
        assert.deepStrictEqual(readDir(fd), filesOf(first))
        assert.deepStrictEqual(r.failed, [{ ts: isoIn(lastMs, 480), te: isoIn(startNow, 480), kind: 'httpError', httpStatus: 500, code: null, attempts: 4, page: 2 }])
        assert.deepStrictEqual([r.added, r.complete, r.timeLast], [100, false, isoIn(lastMs, 480)])
        reqs = []
        setNow(ft(400) + 30 * 60000)
        r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, limit: 100 })
        assert.strictEqual(reqs[0].startTime, lastMs)
        assert.deepStrictEqual(readDir(fd), filesOf(upTo(ft(400))))
        assert.deepStrictEqual([r.added, r.complete, r.failed], [upTo(ft(400)).length - 100, true, undefined])
    })

    it('F10b 同時進行之兩次呼叫(先發者後完成且跨月): 後寫者併入既有內容, 不遺漏', async function() {
        //W19: 寫入前重讀該月檔, 只加既有者所無之筆
        let fdData = path.join(fdRoot, 'f10b')
        let fd = fdOf(fdData)
        let opt = { fdData, timeRequestGap: 0 }
        //甲: 現在為一月中(第60筆後), 請求被扣住; 回應只含其起訖內之筆
        setNow(ft(60) + H)
        let endA = Date.now()
        script = [{ hold: true }]
        let pa = saveFunding('BTC', 'funding', ep(), 'TESTUSDT', opt)
        await arrive(1)
        //乙: 現在為二月, 先完成
        let endB = ft(300) + H
        setNow(endB)
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', opt)
        assert.deepStrictEqual(readDir(fd), filesOf(upTo(endB)))
        held.shift()()
        let ra = await pa
        assert.strictEqual(reqs[0].endTime, endA)
        assert.deepStrictEqual(readDir(fd), filesOf(upTo(endB)), '先發者後寫不得刪去後發者已寫之筆')
        assert.deepStrictEqual([ra.added, ra.segments, ra.complete], [0, [], true])
        //甲處理過之月檔(一月)之末筆
        let janLast = upTo(endB).filter((v) => isoIn(v.fundingTime, 480) < '2020-02').pop()
        assert.strictEqual(ra.timeLast, isoIn(janLast.fundingTime, 480))
        //後發者起點較晚(只寫該月後段), 先發者後寫者補入較早之筆: 依時刻排序
        let opt2 = { fdData: path.join(fdRoot, 'f10b2'), timeRequestGap: 0 }
        setNow(ft(60) + H)
        let endC = Date.now()
        script = [{ hold: true }]
        reqs = []
        let pc = saveFunding('BTC', 'funding', ep(), 'TESTUSDT', opt2)
        await arrive(1)
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { ...opt2, dayStart: '2020-01-15' })
        let from15 = upTo(endC).filter((v) => v.fundingTime >= Date.parse('2020-01-14T16:00:00Z'))
        assert.deepStrictEqual(readDir(fdOf(opt2.fdData)), filesOf(from15), '前提: 後發者只寫後段')
        held.shift()()
        let rc = await pc
        assert.deepStrictEqual(readDir(fdOf(opt2.fdData)), filesOf(upTo(endC)))
        assert.deepStrictEqual([rc.added, rc.complete, rc.timeLast], [upTo(endC).length - from15.length, true, isoIn(upTo(endC).pop().fundingTime, 480)])
    })

    it('F11 不合格之月檔: 比合格之最新月檔新者重抓覆寫; 取完、有取得且整月在起點之後而無筆者刪除; 未取完或未取得任何筆時不刪; 較舊者不動', async function() {
        //W19: 不合格之月檔之處置
        let fdData = path.join(fdRoot, 'f11')
        let fd = fdOf(fdData)
        setNow(ft(400) + 30 * 60000)
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        let exp = filesOf(upTo(ft(400)))
        let jan = exp['20200101000000']
        let janLast = upTo(ft(400)).filter((v) => isoIn(v.fundingTime, 480) < '2020-02').pop()
        let put = () => {
            fs.writeFileSync(path.join(fd, '20200201000000.csv'), 'garbage', 'utf8')
            fs.writeFileSync(path.join(fd, '20200501000000.csv'), 'garbage5', 'utf8')
        }
        let garbage = { 20200101000000: jan, 20200201000000: 'garbage', 20200501000000: 'garbage5' }
        //未取完: 不合格之檔留著
        put()
        reqs = []
        script = [0, 1, 2, 3].map(() => ({ status: 500, body: 'x' }))
        let r = await quiet(() => saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData }))
        assert.deepStrictEqual(reqs[0].startTime, janLast.fundingTime)
        assert.strictEqual(r.complete, false)
        assert.deepStrictEqual(readDir(fd), garbage)
        //中途失敗而已取得部分之筆: 併入取得之月(二月之不合格內容被覆寫), 不刪五月
        script = [{ pass: true }, ...[0, 1, 2, 3].map(() => ({ status: 500, body: 'x' }))]
        r = await quiet(() => saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, limit: 100 }))
        assert.deepStrictEqual([r.complete, r.added], [false, 99])
        assert.strictEqual(readDir(fd)['20200501000000'], 'garbage5')
        assert.notStrictEqual(readDir(fd)['20200201000000'], 'garbage')
        //取完但未取得任何筆(例: 交易對打錯): 不刪不寫
        put()
        reqs = []
        r = await saveFunding('BTC', 'funding', ep(), 'WRONGUSDT', { fdData })
        assert.deepStrictEqual([r.complete, r.added], [true, 0])
        assert.deepStrictEqual(readDir(fd), garbage)
        //取完: 覆寫二月, 刪除整月在起點之後而無筆之五月
        reqs = []
        r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual(reqs.map((q) => q.startTime), [janLast.fundingTime])
        assert.deepStrictEqual(readDir(fd), exp)
        assert.deepStrictEqual(r.segments.map((v) => v.tag), ['20200201000000'])
        //較舊之不合格月檔不檢查、不重抓
        fs.writeFileSync(path.join(fd, '20190901000000.csv'), 'old', 'utf8')
        reqs = []
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.strictEqual(readDir(fd)['20190901000000'], 'old')
        assert.throws(() => readFunding(fdData, 'BTC', 'funding'), (e) => e.message === 'invalid funding file: 20190901000000.csv')
    })

    it('F11b 無任何合格之月檔時(例: 變更時區)自 dayStart 重抓覆寫; 早於起點之月檔不刪', async function() {
        //W19: 變更時區重抓覆寫; 刪除只限本次已涵蓋之月
        let fdData = path.join(fdRoot, 'f11b')
        let fd = fdOf(fdData)
        setNow(ft(400) + 30 * 60000)
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        //更早之月(本次起點之前)
        fs.writeFileSync(path.join(fd, '20191101000000.csv'), 'nov', 'utf8')
        reqs = []
        let r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, timeZone: 'UTC' })
        assert.deepStrictEqual(reqs[0].startTime, Date.parse('2020-01-01T00:00:00Z'))
        assert.strictEqual(r.complete, true)
        assert.deepStrictEqual(readDir(fd), { 20191101000000: 'nov', ...filesOf(upTo(ft(400)), 0) })
        //改回台北但起點較晚: 早於起點之各月檔(UTC所寫)保留
        reqs = []
        r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, timeZone: 'Asia/Taipei', dayStart: '2020-02-01' })
        assert.strictEqual(r.complete, true)
        let now = readDir(fd)
        assert.strictEqual(now['20191101000000'], 'nov')
        assert.strictEqual(now['20200101000000'], filesOf(upTo(ft(400)), 0)['20200101000000'], '一月(早於起點)不動')
        assert.strictEqual(now['20200201000000'], filesOf(upTo(ft(400)).filter((v) => isoIn(v.fundingTime, 480) >= '2020-02'), 480)['20200201000000'])
    })

    it('F11c 起點落在月中時, 該月之不合格月檔不刪(本次未涵蓋整月)', async function() {
        //W19: 刪除只限整月在起點之後
        let fdData = path.join(fdRoot, 'f11c')
        let fd = fdOf(fdData)
        fs.mkdirSync(fd, { recursive: true })
        //三月之不合格檔; 起點三月中, 之後有資料(四月起無, 故以較晚之現在涵蓋)
        fs.writeFileSync(path.join(fd, '20200101000000.csv'), 'jan', 'utf8')
        fs.writeFileSync(path.join(fd, '20200301000000.csv'), 'mar', 'utf8')
        fs.writeFileSync(path.join(fd, '20200401000000.csv'), 'apr', 'utf8')
        setNow(ft(999) + H)
        let r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, dayStart: '2020-01-02' })
        assert.strictEqual(r.complete, true)
        let d = readDir(fd)
        //一月起點在月中: 一月由新筆覆寫; 三月有新筆覆寫; 四月整月在起點之後且無筆: 刪除
        assert.deepStrictEqual(Object.keys(d), ['20200101000000', '20200201000000', '20200301000000'])
        assert.strictEqual(d['20200101000000'], filesOf(SERIES.filter((v) => v.fundingTime >= Date.parse('2020-01-01T16:00:00Z') && isoIn(v.fundingTime, 480) < '2020-02'))['20200101000000'])
        //起點在月中且該月之後無新筆: 不刪
        let fdData2 = path.join(fdRoot, 'f11c2')
        let fd2 = fdOf(fdData2)
        fs.mkdirSync(fd2, { recursive: true })
        fs.writeFileSync(path.join(fd2, '20200301000000.csv'), 'mar', 'utf8')
        script = [{ status: 200, body: [{ ...REG[999], fundingTime: Date.parse('2020-03-31T16:00:00Z') + 5 }] }]
        setNow(Date.parse('2020-04-02T00:00:00Z'))
        r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData: fdData2, dayStart: '2020-03-15' })
        assert.strictEqual(r.complete, true)
        assert.deepStrictEqual(Object.keys(readDir(fd2)), ['20200301000000', '20200401000000'])
        assert.strictEqual(readDir(fd2)['20200301000000'], 'mar')
    })

    it('F12 寫檔失敗: 失敗之月及其後之月皆不寫(不留中間缺月), 列為 saveError; 排除後下次自已寫成之末筆續抓; 刪除失敗只印訊息', async function() {
        //W19: 寫檔失敗之處置
        let fdData = path.join(fdRoot, 'f12')
        let fd = fdOf(fdData)
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        let exp = filesOf(SERIES)
        assert.deepStrictEqual(Object.keys(exp), ['20200101000000', '20200201000000', '20200301000000'], '前提: 三個月')
        fs.rmSync(path.join(fd, '20200201000000.csv'))
        fs.rmSync(path.join(fd, '20200301000000.csv'))
        fs.mkdirSync(path.join(fd, '20200201000000.csv', 'x'), { recursive: true })
        setNow(ft(999) + H)
        let startNow = Date.now()
        let r = await quiet(() => saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData }))
        assert.strictEqual(r.complete, false)
        assert.deepStrictEqual(r.segments, [])
        let feb1 = SERIES.find((v) => isoIn(v.fundingTime, 480) >= '2020-02')
        assert.deepStrictEqual(r.failed, [{ ts: isoIn(feb1.fundingTime, 480), te: isoIn(startNow, 480), kind: 'saveError', httpStatus: null, code: null, attempts: 0, page: null }])
        //W42: 印出寫檔失敗(月檔名稱不含根資料夾之路徑)
        assert.deepStrictEqual(logs.filter((v) => v.startsWith('can not save file')), ['can not save file BTC/funding/fundingRate/20200201000000.csv (Error EISDIR)'])
        assert.strictEqual(fs.existsSync(path.join(fd, '20200301000000.csv')), false, '其後之月不寫')
        assert.deepStrictEqual(fs.readdirSync(fd).filter((n) => n.endsWith('.tmp')), [], '不留暫存檔')
        fs.rmSync(path.join(fd, '20200201000000.csv'), { recursive: true })
        reqs = []
        r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual(readDir(fd), exp)
        assert.strictEqual(r.complete, true)
        //不合格且無筆之月檔為資料夾(刪除失敗): 印訊息, 不中斷
        fs.mkdirSync(path.join(fd, '20200501000000.csv'), { recursive: true })
        logs = []
        r = await quiet(() => saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData }))
        assert.strictEqual(r.complete, true)
        assert.deepStrictEqual(logs.filter((v) => v.startsWith('can not remove file')), ['can not remove file BTC/funding/fundingRate/20200501000000.csv (Error EISDIR)'])
    })

    it('F13 無資料(上市前): 只建資料夾、不寫檔, added 0 且 complete 為 true', async function() {
        //W19: 無新筆不寫; W36: 資料夾於送出請求前即建立
        setNow(T0 - 24 * H)
        let fdData = path.join(fdRoot, 'f13')
        let r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, dayStart: '2019-12-01' })
        assert.deepStrictEqual(r, { fd: fdOf(fdData), timeFrom: '2019-12-01T00:00:00', timeLast: undefined, added: 0, segments: [], complete: true })
        assert.deepStrictEqual(fs.readdirSync(fdOf(fdData)), [])
        assert.strictEqual(reqs.length, 1)
    })

    it('F18 資料夾建不起來(fdData指向一般檔案、上層為檔案): 於任何請求之前以固定訊息 reject(不帶路徑, 錯誤碼於 code), 該檔不變', async function() {
        //W36: 比照 saveData; 修前送出全部請求後才以 saveError 列於 failed
        setNow(ft(5) + H)
        let fp = path.join(fdRoot, 'f18.txt')
        fs.writeFileSync(fp, 'x', 'utf8')
        for (let fdData of [fp, path.join(fp, 'sub')]) {
            reqs = []
            await assert.rejects(saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData }), (err) => {
                assert.deepStrictEqual([err.message, typeof err.code], ['failed to create the data folder', 'string'])
                return true
            })
            assert.strictEqual(reqs.length, 0)
        }
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), 'x')
    })

    it('F13b saveFunding 與 syncFunding 之引數: 一般參數、opt、dayStart、timeZone、fdData無效即拒(saveFunding reject、syncFunding同步throw), 不連網、不建夾、未啟動計時器', async function() {
        //W22: 一般參數(K2、§5.1)、V4、決定資料口徑與寫入目標之opt(§11)給了而無效即拒; V17檢測先於任何副作用
        //工作目錄改為夾具內之空資料夾: 無效之fdData(''解析為工作目錄、改用預設為'./data')若被放行(修前版或變異), 寫入落在夾具內而隨夾具清除, 不寫到套件根
        let cwd0 = process.cwd()
        let here = path.join(fdRoot, 'f13b-cwd')
        fs.mkdirSync(here, { recursive: true })
        let fdData = path.join(fdRoot, 'f13b')
        let ok = () => ({ name: 'BTC', type: 'funding', endpoint: ep(), symbol: 'TESTUSDT' })
        let cases = []
        for (let k of ['name', 'type']) {
            for (let v of [undefined, null, '', 7, ['a'], new String('a')]) { //eslint-disable-line no-new-wrappers
                cases.push([{ ...ok(), [k]: v }, { fdData }, `invalid ${k}: must be a non-empty string`])
            }
            cases.push([{ ...ok(), [k]: 'a\0SECRET' }, { fdData }, `invalid ${k}: must not contain a NUL character`])
        }
        for (let v of [undefined, '', 'SECRET-HOST', 'ftp://x/y']) {
            cases.push([{ ...ok(), endpoint: v }, { fdData }, 'invalid endpoint: must be an http or https URL'])
        }
        cases.push([{ ...ok(), symbol: '' }, { fdData }, 'invalid symbol: must be a non-empty string'])
        cases.push([ok(), [], 'invalid opt: must be a readable object'])
        cases.push([ok(), 'x', 'invalid opt: must be a readable object'])
        let mDay = 'invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z'
        for (let v of ['', 7, '2020-1-1', '2019-02-29', 'SECRET', '0000-01-01', '0099-12-31', '0075-01-01', '0100-01-01', '1969-12-31']) {
            cases.push([ok(), { fdData, dayStart: v }, mDay])
        }
        //dayStart之00:00依timeZone換算為負值者拒(未給timeZone為Asia/Taipei)
        cases.push([ok(), { fdData, dayStart: '1970-01-01' }, mDay])
        cases.push([ok(), { fdData, dayStart: '1970-01-01', timeZone: 'Etc/GMT-8' }, mDay])
        for (let v of ['', 8]) {
            cases.push([ok(), { fdData, timeZone: v }, 'invalid opt.timeZone: must be a non-empty string'])
        }
        cases.push([ok(), { fdData, timeZone: 'SECRET/Zone' }, 'invalid opt.timeZone: must be an IANA time zone name on this runtime, e.g. \'Etc/GMT-8\''])
        for (let v of ['', 7, false, ['./x'], {}]) {
            cases.push([ok(), { fdData: v }, 'invalid opt.fdData: must be a non-empty string'])
        }
        cases.push([ok(), { fdData: `${fdData}\0SECRET` }, 'invalid opt.fdData: must not contain a NUL character'])
        let hostile = {}
        Object.defineProperty(hostile, 'fdData', {
            enumerable: true,
            get() {
                throw new Error('SECRET')
            },
        })
        cases.push([ok(), hostile, 'invalid opt.fdData: must be a non-empty string'])
        let si = globalThis.setInterval
        let timersStarted = 0
        globalThis.setInterval = (...a) => {
            timersStarted++
            return si(...a)
        }
        process.chdir(here)
        try {
            for (let i = 0; i < cases.length; i++) {
                let [a, opt, m] = cases[i]
                let p = null
                assert.doesNotThrow(() => {
                    p = saveFunding(a.name, a.type, a.endpoint, a.symbol, opt)
                }, `第${i}案不得同步拋`)
                await assert.rejects(p, (err) => {
                    assert.strictEqual(err.message, m, `saveFunding 第${i}案`)
                    return true
                })
                assert.throws(() => syncFunding(a.name, a.type, a.endpoint, a.symbol, opt), (err) => {
                    assert.strictEqual(err.message, m, `syncFunding 第${i}案`)
                    return true
                })
            }
        }
        finally {
            globalThis.setInterval = si
            process.chdir(cwd0)
        }
        assert.strictEqual(timersStarted, 0)
        assert.strictEqual(reqs.length, 0)
        assert.strictEqual(fs.existsSync(fdData), false)
        assert.deepStrictEqual(fs.readdirSync(here), [], '未寫入工作目錄(含預設資料夾./data)')
    })

    it('F13c 儲存之資料夾: fdData未給(或null)時為./data; 執行參數無效改用預設而照常執行', async function() {
        //W22: 未給取預設; K3
        setNow(ft(5) + H)
        //交易所無此交易對之資料, 不寫任何檔, 只看所建與回傳之資料夾; 工作目錄暫改為夾具內
        let here = path.join(fdRoot, 'f13c-cwd')
        fs.mkdirSync(here, { recursive: true })
        let cwd0 = process.cwd()
        let r = null
        process.chdir(here)
        try {
            for (let opt of [{ fdData: null }, undefined]) {
                r = await saveFunding('BTCnone', 'funding', ep(), 'WRONGUSDT', opt)
                assert.strictEqual(r.fd, path.join(here, 'data', 'BTCnone', 'funding', FUNDING_FOLDER))
                assert.deepStrictEqual(fs.readdirSync(r.fd), [])
            }
        }
        finally {
            process.chdir(cwd0)
        }
        reqs = []
        r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'f13c'), limit: 'x', retryTimes: {}, timeRequestGap: -1, useShowLog: 'yes' })
        assert.deepStrictEqual([r.complete, r.added], [true, upTo(ft(5) + H).length])
        assert.deepStrictEqual(reqs.map((q) => q.limit), [1000])
    })

    it('F14 syncFunding: run 即呼叫 saveFunding(執行參數為轉換後之數值)並寫入; useShowLog 印執行與完成', async function() {
        //W20
        setNow(ft(30) + H)
        let fdData = path.join(fdRoot, 'f14')
        let si = globalThis.setInterval
        let delays = []
        globalThis.setInterval = (fn, ms) => {
            delays.push(ms)
            return 1
        }
        let ci = globalThis.clearInterval
        let cleared = []
        globalThis.clearInterval = (t) => cleared.push(t)
        let done = null
        let fin = new Promise((resolve) => {
            done = resolve
        })
        let log = console.log
        let seen = []
        console.log = (...a) => {
            seen.push(a.join(' '))
            if (a[0] === 'syncFunding finish') {
                done()
            }
        }
        try {
            let p = WDwdataBinance().syncFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, dayStart: '2020-01-02', limit: '9', timeRequestGap: '0', timeSyncInterval: '600000', useShowLog: true })
            p.run()
            await fin
            p.stop()
        }
        finally {
            console.log = log
            globalThis.setInterval = si
            globalThis.clearInterval = ci
        }
        //dayStart 2020-01-02(台北)= 2020-01-01T16:00Z 起: 第2~30筆(含第9筆之特別), 每頁9筆
        let exp = between(Date.parse('2020-01-01T16:00:00Z'), ft(30) + H)
        assert.strictEqual(exp.length, 30, '前提')
        assert.deepStrictEqual(reqs.map((q) => [q.startTime, q.limit]), [[Date.parse('2020-01-01T16:00:00Z'), 9], [exp[8].fundingTime, 9], [exp[15].fundingTime, 9], [exp[23].fundingTime, 9]])
        assert.deepStrictEqual(waits, [], 'timeRequestGap 為 0')
        assert.deepStrictEqual(delays, [600000])
        assert.deepStrictEqual(cleared, [1])
        assert.deepStrictEqual(readFunding(fdData, 'BTC', 'funding'), recs(exp, 480))
        assert.ok(seen[0].startsWith('syncFunding run...'))
    })

    it('F14b syncFunding 之同步間隔: 未給為60000; 超過計時器上限、0、非整數改用預設(免得計時器以1毫秒觸發)', async function() {
        //W22: 計時毫秒超出範圍改用預設
        let si = globalThis.setInterval
        let delays = []
        globalThis.setInterval = (fn, ms) => {
            delays.push(ms)
            return 1
        }
        let ci = globalThis.clearInterval
        globalThis.clearInterval = () => {}
        let runs = []
        try {
            for (let v of [undefined, 3000000000, 0, 'abc', 1.5, 2147483647, 5]) {
                let p = syncFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData: path.join(fdRoot, 'f14b'), timeSyncInterval: v, dayStart: '2021-01-01' })
                runs.push(p)
                p.run()
                p.stop()
            }
        }
        finally {
            globalThis.setInterval = si
            globalThis.clearInterval = ci
        }
        assert.deepStrictEqual(delays, [60000, 60000, 60000, 60000, 60000, 2147483647, 5])
    })

    it('F15 syncFunding: 前一輪未結束時略過該次觸發(不重入); 完成後之觸發再執行', async function() {
        //W20: 前一輪未結束時略過
        let si = globalThis.setInterval
        let ci = globalThis.clearInterval
        let ticks = []
        globalThis.setInterval = (fn) => {
            ticks.push(fn)
            return 1
        }
        globalThis.clearInterval = () => {}
        let log = console.log
        let finN = 0
        let wake = null
        console.log = (...a) => {
            if (a[0] === 'syncFunding finish') {
                finN++
                if (wake) {
                    wake()
                }
            }
        }
        let finished = (n) => new Promise((resolve) => {
            wake = () => finN >= n && resolve()
            wake()
        })
        setNow(ft(5) + H)
        let fdData = path.join(fdRoot, 'f15')
        script = [{ hold: true }]
        try {
            let p = syncFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData, timeRequestGap: 0, useShowLog: true })
            p.run()
            await arrive(1)
            assert.strictEqual(ticks.length, 1, '前提: run 建立一個計時器')
            ticks[0]()
            ticks[0]()
            //否定斷言之觀察窗: 第一輪之請求被扣住期間, 兩次觸發皆不得再送請求
            await new Promise((resolve) => setTimeout(resolve, 300))
            assert.strictEqual(reqs.length, 1)
            held.shift()()
            await finished(1)
            assert.strictEqual(reqs.length, 1)
            assert.deepStrictEqual(readFunding(fdData, 'BTC', 'funding'), recs(upTo(ft(5) + H), 480))
            ticks[0]()
            await finished(2)
            assert.strictEqual(reqs.length, 2, '完成後之觸發再執行')
            p.stop()
        }
        finally {
            globalThis.setInterval = si
            globalThis.clearInterval = ci
            console.log = log
        }
    })

    it('F16 彙整之根同 saveData 合併K線之根: 台北之 1day(由 8hr 合併)之各根開始時間一致', async function() {
        //W21: 各根之界線同一組 interval、opt 之 saveData 之K線
        let fdData = path.join(fdRoot, 'f16')
        setNow(Date.parse('2020-01-12T00:00:00Z'))
        let opt = { fdData, dayStart: '2020-01-02', timeZone: 'Asia/Taipei' }
        let s = await quiet(() => saveData('BTC', 'price', `http://127.0.0.1:${port}/api/v3/klines`, 'TESTUSDT', '1day', opt))
        let fd = s.aggregate.fd
        let opens = fs.readdirSync(fd).filter((n) => n.endsWith('.csv')).sort()
            .flatMap((n) => fs.readFileSync(path.join(fd, n), 'utf8').split('\n').filter((l) => l !== '').map((l) => l.split(', ')[0]))
        assert.ok(opens.length >= 8, '前提: 合併出多根日線')
        //每根之第1毫秒與末毫秒各放一筆
        let records = opens.flatMap((time, i) => {
            let o = Date.parse(`${time}Z`) - 8 * H
            return [{ timeMs: o, rateText: `0.000${10 + i}` }, { timeMs: o + 24 * H - 1, rateText: '0.00000001' }]
        })
        let bars = aggregateFunding(records, '1day', opt)
        assert.deepStrictEqual(bars.map((v) => v.time), opens)
        assert.ok(bars.every((v) => v.count === 2))
    })

    it('F17 讀不到最新之月檔(狀態、大小、內容)或列舉資料夾失敗: saveFunding 於任何連網之前以固定訊息 reject, 各月檔不變; readFunding 以同一訊息拋出; 恢復後照常續抓', async function() {
        //W43(W19、W20): 當成不合格者會自較舊之末筆重抓, 並以本次取得者覆寫該月檔
        let fdData = path.join(fdRoot, 'f17')
        let fd = fdOf(fdData)
        setNow(ft(990) + H)
        await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        let fp = path.join(fd, '20200301000000.csv')
        let before = snap(fd)
        assert.deepStrictEqual(Object.keys(before), ['20200101000000.csv', '20200201000000.csv', '20200301000000.csv'], '前提: 三個月')
        setNow(ft(999) + H)
        for (let [fn, p, msg] of [['lstatSync', fp, 'failed to read the state of a data file'], ['statSync', fp, 'failed to read the state of a data file'], ['readFileSync', fp, 'failed to read a data file'], ['readdirSync', fd, 'failed to read the data folder']]) {
            for (let code of ['EPERM', 'EBUSY']) {
                reqs = []
                let w = await withFault([{ fn, fp: p, code }], () => saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData }))
                assert.deepStrictEqual([w.hits, w.r, w.err && w.err.message, w.err && w.err.code, reqs], [[1], undefined, msg, code, []], `saveFunding ${fn} ${code}`)
                assert.deepStrictEqual(snap(fd), before, `${fn} ${code} 月檔不變`)
                let q = withFault([{ fn, fp: p, code }], () => readFunding(fdData, 'BTC', 'funding'))
                assert.deepStrictEqual([q.hits, q.r, q.err && q.err.message, q.err && q.err.code], [[1], undefined, msg, code], `readFunding ${fn} ${code}`)
            }
        }
        let r = await saveFunding('BTC', 'funding', ep(), 'TESTUSDT', { fdData })
        assert.deepStrictEqual([r.complete, reqs[0].startTime], [true, ft(990)], '恢復後: 自已存之末筆續抓')
        assert.deepStrictEqual(readDir(fd), filesOf(SERIES))
        assert.deepStrictEqual(readFunding(fdData, 'BTC', 'funding'), recs(SERIES, 480))
    })

})
