import assert from 'assert'
import fs from 'fs'
import path from 'path'
import http from 'http'
import timers from '../src/timers.mjs'
import { fundingPace } from '../src/downloadFunding.mjs'
import * as dm from '../src/downloadMetrics.mjs'
import * as sm from '../src/saveMetrics.mjs'
import saveData from '../src/saveData.mjs'
import WDwdataBinance from '../src/WDwdataBinance.mjs'
import { install, setNow, uninstall } from './tools/fakeClock.mjs'
import { makeZip } from './tools/zipFixture.mjs'
import { withFault, snap } from './tools/fsFault.mjs'


//規格: sgud/rule/rulebook.md W28(逐日下載: 請求之日、網址、404、重試與停止、頻率)、W29(落檔、續抓、完整性、不合格之月檔、寫檔失敗)、W30(readMetrics、syncMetrics)、W31(彙整之界線同K線)、W43(讀不到月檔者失敗)
//全程只連本機假資料檔伺服器(listen(0))與假時鐘, 不連真實交易所; 重試與節制之等待由 timers.sleep 注入(記錄毫秒數並令假時鐘前進, 不真的等待)
//新模組以命名空間匯入(修前版無此檔時整檔載入失敗, 即為紅)

//downloadMetrics, saveMetrics: 直接匯入之預設匯出(另以WDwdataBinance()之掛出各呼叫一次)
let downloadMetrics = (...a) => dm.default(...a)
let saveMetrics = (...a) => sm.default(...a)

let H = 3600 * 1000
let DAY = 24 * H
let T0 = Date.parse('2024-01-01T00:00:00Z')
let fdRoot = path.resolve('./test/_tmp/api-metrics')
let SYM = 'TESTUSDT'
let HEAD = 'create_time,symbol,sum_open_interest,sum_open_interest_value,count_toptrader_long_short_ratio,sum_toptrader_long_short_ratio,count_long_short_ratio,sum_taker_long_short_vol_ratio'

//NOW0, 預設之「現在」(2024-02-05 03:00 UTC): 前一個UTC日為02-04
let NOW0 = Date.parse('2024-02-05T03:00:00Z')

//PUBLISHED, 假伺服器有檔之日(UTC); 02-01與02-04無檔(404); 可於案內增加(發布)
let PUBLISHED_DEF = ['2024-01-29', '2024-01-30', '2024-01-31', '2024-02-02', '2024-02-03']
let published = new Set(PUBLISHED_DEF)

//valuesAt, 第g個5分鐘(自2024-01-01 00:00 UTC起)之6欄原字串(各欄逐列相異): 部分列之大戶比為空("")、吃單比為空(未加引號)、全體帳戶比為0E-8
let pad = (g, k) => String((g * k) % 100000000).padStart(8, '0')
let valuesAt = (g) => [
    `${10000 + g}.${pad(g, 7919)}`,
    `${50000000 + g * 3}.${pad(g, 104729)}`,
    g % 50 === 7 ? '' : `1.${pad(g, 31)}`,
    g % 40 === 3 ? '' : `2.${pad(g, 37)}`,
    g % 97 === 5 ? '0E-8' : `3.${pad(g, 41)}`,
    g % 12 === 11 ? '' : `0.${pad(g, 43)}`,
]

//MISSING_SLOTS, 02-02缺之5分鐘(交易所之日檔亦有缺列)
let MISSING_SLOTS = new Set([100, 101, 102, 103, 104, 105])

//sourceRows, 某日之各列(依時刻遞增, 不重複; 即解析之應有結果)
let sourceRows = (day) => {
    let d0 = Date.parse(`${day}T00:00:00Z`)
    let rs = []
    for (let i = 0; i < 288; i++) {
        if (day === '2024-02-02' && MISSING_SLOTS.has(i)) {
            continue
        }
        let ms = d0 + i * 300000
        rs.push({ timeMs: ms, values: valuesAt((ms - T0) / 300000) })
    }
    return rs
}

//csvOf, 某日之CSV(交易所之樣態): 01-30每列重複兩次、01-31未排序; 大戶比之空值寫為"", 吃單比之空值不加引號
let csvOf = (day) => {
    let ls = sourceRows(day).map((r) => {
        let t = new Date(r.timeMs).toISOString().slice(0, 19).replace('T', ' ')
        let v = r.values.map((x, k) => (x === '' && (k === 2 || k === 3) ? '""' : x))
        return `${t},${SYM},${v.join(',')}`
    })
    if (day === '2024-01-30') {
        ls = ls.flatMap((l) => [l, l])
    }
    if (day === '2024-01-31') {
        ls = ls.map((l, i) => [(i * 89) % ls.length, l]).sort((a, b) => a[0] - b[0]).map((v) => v[1])
    }
    return `${HEAD}\n${ls.join('\n')}\n`
}
let zipCache = new Map()
let zipOf = (day) => {
    if (!zipCache.has(day)) {
        zipCache.set(day, makeZip([{ name: `${SYM}-metrics-${day}.csv`, data: csvOf(day) }]))
    }
    return zipCache.get(day)
}

//isoIn, 不經dayjs之時間字串(固定偏移, 分鐘)
let isoIn = (ms, offMin) => new Date(ms + offMin * 60000).toISOString().slice(0, 19)

//recOf, 對照之一筆(同downloadMetrics之回傳)
let KEYS = ['sumOpenInterest', 'sumOpenInterestValue', 'countToptraderLongShortRatio', 'sumToptraderLongShortRatio', 'countLongShortRatio', 'sumTakerLongShortVolRatio']
let recOf = (r, offMin) => {
    let o = { time: isoIn(r.timeMs, offMin), timeMs: r.timeMs }
    KEYS.forEach((k, i) => {
        o[k] = r.values[i] === '' ? null : Number(r.values[i])
    })
    return o
}

//rowsIn, 對照: 有檔之各日之列中時刻在[s, e]者
let rowsIn = (s, e) => [...published].sort().flatMap(sourceRows).filter((r) => r.timeMs >= s && r.timeMs <= e)

//filesOf, 對照之月檔(固定偏移): { tag: 內容 }
let filesOf = (rs, offMin = 480) => {
    let m = {}
    for (let r of rs) {
        let tag = `${isoIn(r.timeMs, offMin).slice(0, 7).replace('-', '')}01000000`
        m[tag] = m[tag] || []
        m[tag].push([isoIn(r.timeMs, offMin), r.timeMs, ...r.values].join(', '))
    }
    let out = {}
    for (let k of Object.keys(m).sort()) {
        out[k] = m[k].join('\n')
    }
    return out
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

let fdOf = (fdData) => path.resolve(fdData, 'BTC', 'metrics', sm.METRICS_FOLDER)

//假資料檔伺服器: /m/<交易對>/<交易對>-metrics-<YYYY-MM-DD>.zip 依published回應zip或404(S3之XML); /api/v3/klines 依週期回應各根(供界線之對照); script 依序覆寫回應({ pass } 為照常, { hold } 扣住由測試放行)
let script = []
let reqs = []
let waits = []
let held = []
let onReq = null
let sleepReal = timers.sleep
let server = null
let port = 0
let ep = () => `http://127.0.0.1:${port}/m`
let reMetricsPath = /^\/m\/([^/]+)\/([^/]+)-metrics-(\d{4}-\d{2}-\d{2})\.zip$/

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

//dayOfReq, 請求之日檔之日期
let daysOf = (rs) => rs.map((q) => q.day)


describe('api-metrics', function() {

    before(async function() {
        timers.sleep = async (ms) => {
            waits.push(ms)
            setNow(Date.now() + ms)
        }
        server = http.createServer((req, res) => {
            let u = new URL(req.url, 'http://127.0.0.1')
            if (u.pathname === '/api/v3/klines') {
                let num = (k) => Number(u.searchParams.get(k))
                let step = { '8h': 8 * H, '1h': H }[u.searchParams.get('interval')]
                let rows = []
                for (let o = Math.ceil(num('startTime') / step) * step; o <= num('endTime') && o <= Date.now() && rows.length < num('limit'); o += step) {
                    rows.push([o, '1', '2', '0', '1', '3', o + step - 1, '4', 5, '6', '7', '0'])
                }
                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify(rows))
                return
            }
            let m = reMetricsPath.exec(u.pathname)
            let q = { raw: req.url, path: u.pathname, search: u.search, day: m ? m[3] : null, headers: req.headers, at: Date.now() }
            reqs.push(q)
            let s = script.length > 0 ? script.shift() : { pass: true }
            let normal = () => {
                if (m && m[1] === SYM && m[2] === SYM && published.has(m[3])) {
                    res.writeHead(200, { 'Content-Type': 'binary/octet-stream' })
                    res.end(zipOf(m[3]))
                    return
                }
                res.writeHead(404, { 'Content-Type': 'application/xml' })
                res.end('<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code></Error>')
            }
            if (s.hold) {
                held.push(normal)
            }
            else if (!s.pass) {
                res.writeHead(s.status, { 'Content-Type': 'text/html', ...(s.headers || {}) })
                res.end(s.body === undefined ? '<html>error</html>' : s.body)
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
        install(NOW0)
    })

    beforeEach(function() {
        script = []
        reqs = []
        waits = []
        logs = []
        held = []
        onReq = null
        published = new Set(PUBLISHED_DEF)
        fundingPace.last = null
        dm.metricsPace.last = null
        setNow(NOW0)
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

    it('M1 downloadMetrics: 逐UTC日各一個請求(GET, 網址<endpoint>/<symbol>/<symbol>-metrics-<日>.zip, 不帶查詢參數); 回傳區間內之各筆(依時刻遞增, 重複列只一筆), 空值為null、0E-8為0; 時間字串依timeZone', async function() {
        //W28: 請求之日與網址; W27: 重複與未排序之處置; 回傳之各筆
        let s = Date.parse('2024-01-30T00:00:00Z')
        let e = Date.parse('2024-01-31T23:59:59Z') + 999
        let exp = rowsIn(s, e)
        //前提: 01-30之檔每列重複兩次、01-31之檔未排序; 對照含空值與0E-8
        assert.strictEqual(csvOf('2024-01-30').trim().split('\n').length - 1, 576, '前提: 重複列')
        let ms31 = csvOf('2024-01-31').trim().split('\n').slice(1).map((l) => Date.parse(`${l.slice(0, 19).replace(' ', 'T')}Z`))
        assert.ok(ms31.some((v, i) => i > 0 && v < ms31[i - 1]), '前提: 未排序')
        assert.strictEqual(exp.length, 576)
        assert.ok(exp.some((r) => r.values.includes('')) && exp.some((r) => r.values.includes('0E-8')), '前提: 含空值與0E-8')
        let r = await WDwdataBinance().downloadMetrics(ep(), SYM, '2024-01-30T00:00:00', '2024-01-31T23:59:59', { timeZone: 'UTC' })
        assert.deepStrictEqual(r, exp.map((v) => recOf(v, 0)))
        assert.ok(r.some((v) => v.countToptraderLongShortRatio === null) && r.some((v) => v.countLongShortRatio === 0), '空值為null、0E-8為0')
        assert.deepStrictEqual(reqs.map((q) => q.raw), [`/m/${SYM}/${SYM}-metrics-2024-01-30.zip`, `/m/${SYM}/${SYM}-metrics-2024-01-31.zip`], '請求之原始網址(不帶?)')
        assert.strictEqual(reqs[0].headers.accept, 'application/json')
        //台北: 同一區間之台北時間字串; 請求之日相同
        reqs = []
        r = await downloadMetrics(ep(), SYM, '2024-01-30T08:00:00', '2024-02-01T07:59:59', { timeZone: 'Asia/Taipei' })
        assert.deepStrictEqual(r, exp.map((v) => recOf(v, 480)))
        assert.deepStrictEqual(daysOf(reqs), ['2024-01-30', '2024-01-31'])
        //+05:30之固定偏移字串
        r = await downloadMetrics(ep(), SYM, '2024-01-30T05:30:00', '2024-02-01T05:29:59', { timeZone: '+05:30' })
        assert.deepStrictEqual(r, exp.map((v) => recOf(v, 330)))
        //區間在一日之中: 只請求該日, 只回區間內(timeEnd含該秒)
        reqs = []
        r = await downloadMetrics(ep(), SYM, '2024-01-30T10:00:00', '2024-01-30T10:55:00', { timeZone: 'UTC' })
        assert.deepStrictEqual(r, rowsIn(Date.parse('2024-01-30T10:00:00Z'), Date.parse('2024-01-30T10:55:00Z') + 999).map((v) => recOf(v, 0)))
        assert.strictEqual(r.length, 12)
        assert.deepStrictEqual(daysOf(reqs), ['2024-01-30'])
    })

    it('M1b 請求之日: 起訖所在之UTC日逐日(跨年、閏年2月29日、平年), 起訖同日為一日, 訖日以現在之前一個UTC日為上限, 起日晚於上限不請求', async function() {
        //W28: 請求之日; 第846項: 日期之列舉改用wsemi之getTimeBetween(起訖相同回單項)
        let o = { timeZone: 'UTC', timeRequestGap: 0 }
        let cases = [
            ['2023-12-31T23:59:59', '2024-01-02T00:00:00', ['2023-12-31', '2024-01-01', '2024-01-02']], //跨年
            ['2020-02-28T00:00:00', '2020-03-01T00:00:00', ['2020-02-28', '2020-02-29', '2020-03-01']], //閏年
            ['2023-02-28T12:00:00', '2023-03-01T12:00:00', ['2023-02-28', '2023-03-01']], //平年
            ['2024-01-31T10:00:00', '2024-01-31T10:00:00', ['2024-01-31']], //起訖同一時刻
            ['2024-01-31T00:00:00', '2024-01-31T23:59:59', ['2024-01-31']], //起訖同日
            ['2024-02-04T00:00:00', '2024-02-09T00:00:00', ['2024-02-04']], //上限: 現在(02-05 03:00Z)之前一個UTC日
        ]
        for (let [ts, te, days] of cases) {
            reqs = []
            let r = await quiet(() => dm.downloadMetricsDetail(ep(), SYM, ts, te, o))
            assert.deepStrictEqual(daysOf(reqs), days, `${ts} ${te}`)
            assert.strictEqual(r.days, days.length)
        }
        //時區: 請求之日依UTC而非當地日(台北2024-01-01T07:59:59為UTC之2023-12-31)
        reqs = []
        await quiet(() => dm.downloadMetricsDetail(ep(), SYM, '2024-01-01T07:59:59', '2024-01-01T08:00:00', { timeZone: 'Asia/Taipei', timeRequestGap: 0 }))
        assert.deepStrictEqual(daysOf(reqs), ['2023-12-31', '2024-01-01'])
        //起日晚於上限: 不請求
        reqs = []
        let r = await dm.downloadMetricsDetail(ep(), SYM, '2024-02-05T00:00:00', '2024-02-05T00:00:00', o)
        assert.deepStrictEqual([reqs, r.days, r.complete], [[], 0, true])
        //上限為現在之前一個UTC日, 與現在之時分無關(當日尚未結束): 剛過午夜與將近午夜
        for (let now of ['2024-02-05T00:00:01Z', '2024-02-05T23:59:59Z']) {
            setNow(Date.parse(now))
            reqs = []
            await quiet(() => dm.downloadMetricsDetail(ep(), SYM, '2024-02-03T00:00:00', '2024-02-09T00:00:00', o))
            assert.deepStrictEqual(daysOf(reqs), ['2024-02-03', '2024-02-04'], now)
        }
    })

    it('M1c 請求之日(fetchMetricsDays): 年份0000~0099之日照列(0000為閏年, 0099之次日為0100); 超出0000~9999之時刻不請求', async function() {
        //第846項: wsemi版超出年份0000~9999回[](舊版自寫之日迴圈照算為'-000001-06'之類之字串而請求); 公開入口之timeStart限0100年以後, 本案為內部函數之邊界
        let fo = { retryTimes: 0, timeRetry: 0, timeRetryMax: 0, timeRequest: 5000 }
        let fu = { timeRequestGap: 0 }
        let run = async (s, e) => {
            reqs = []
            let r = await dm.fetchMetricsDays(ep(), SYM, Date.parse(`${s}Z`), Date.parse(`${e}Z`), fo, fu)
            return [daysOf(reqs), r.days, r.missingDays, r.complete]
        }
        let leap = ['0000-02-28', '0000-02-29', '0000-03-01']
        assert.deepStrictEqual(await run('0000-02-28T12:00:00', '0000-03-01T12:00:00'), [leap, 3, leap, true])
        let turn = ['0099-12-31', '0100-01-01']
        assert.deepStrictEqual(await run('0099-12-31T00:00:00', '0100-01-01T00:00:00'), [turn, 2, turn, true])
        assert.deepStrictEqual(await run('-000001-06-01T00:00:00', '-000001-06-01T12:00:00'), [[], 0, [], true])
        //非有限之起訖: 不請求(同舊版之日迴圈), 不拋錯
        for (let [s, e] of [[NaN, T0], [T0, NaN], [T0, -Infinity]]) {
            reqs = []
            let r = await dm.fetchMetricsDays(ep(), SYM, s, e, fo, fu)
            assert.deepStrictEqual([reqs.length, r.days, r.complete], [0, 0, true], `${s} ${e}`)
        }
    })

    it('M2 無檔(404)之日: 略過而不算失敗、不重試; 尚未結束之UTC日不請求; 請求之日皆無檔時回[]並印一行', async function() {
        //W28: 404為該日無檔; 只請求已結束之日(至現在之前一個UTC日)
        let r = await dm.downloadMetricsDetail(ep(), SYM, '2024-01-31T00:00:00', '2024-02-03T23:59:59', { timeZone: 'UTC' })
        assert.deepStrictEqual(daysOf(reqs), ['2024-01-31', '2024-02-01', '2024-02-02', '2024-02-03'], '404之日只一個請求')
        assert.deepStrictEqual([r.complete, r.days, r.files, r.missingDays, r.fail], [true, 4, 3, ['2024-02-01'], null])
        assert.deepStrictEqual(r.result, rowsIn(Date.parse('2024-01-31T00:00:00Z'), Date.parse('2024-02-04T00:00:00Z') - 1).map((v) => recOf(v, 0)))
        assert.strictEqual(r.result.filter((v) => v.time.startsWith('2024-02-02')).length, 288 - 6, '前提: 02-02缺6列')
        //終點在未來: 至現在(02-05 03:00Z)之前一個UTC日(02-04)為止, 02-04無檔
        reqs = []
        r = await dm.downloadMetricsDetail(ep(), SYM, '2024-02-03T00:00:00', '2024-12-31T00:00:00', { timeZone: 'UTC' })
        assert.deepStrictEqual([daysOf(reqs), r.missingDays, r.result.length], [['2024-02-03', '2024-02-04'], ['2024-02-04'], 288])
        //區間只在今日以後: 不請求, 回[], 不印無檔之行
        reqs = []
        assert.deepStrictEqual(await quiet(() => downloadMetrics(ep(), SYM, '2024-02-05T00:00:00', '2024-02-06T00:00:00', { timeZone: 'UTC' })), [])
        assert.deepStrictEqual([reqs, logs], [[], []])
        //請求之日皆無檔: [], 印一行(交易對或端點可能有誤)
        reqs = []
        r = await quiet(() => downloadMetrics(ep(), SYM, '2024-02-01T00:00:00', '2024-02-01T23:59:59', { timeZone: 'UTC' }))
        assert.deepStrictEqual(r, [])
        assert.deepStrictEqual(logs, [`no metrics file for symbol[${SYM}] days[1] from[2024-02-01] to[2024-02-01]`])
        logs = []
        r = await quiet(() => downloadMetrics(ep(), 'NOSUCHUSDT', '2024-01-30T00:00:00', '2024-01-31T23:59:59', { timeZone: 'UTC' }))
        assert.deepStrictEqual(r, [])
        assert.deepStrictEqual(logs, ['no metrics file for symbol[NOSUCHUSDT] days[2] from[2024-01-30] to[2024-01-31]'])
        //有檔時不印
        logs = []
        await quiet(() => downloadMetrics(ep(), SYM, '2024-01-31T00:00:00', '2024-02-01T23:59:59', { timeZone: 'UTC' }))
        assert.deepStrictEqual(logs, [])
    })

    it('M3 失敗: 5xx重試(1、3、9秒)後仍失敗則回undefined並印失敗之日, 不再請求其後之日; 5xx後成功則照常; HTTP 200而zip或CSV不合格重試並各印一行; 418、429超過上限、403用盡皆停止', async function() {
        //W28: 重試、逾時、分類與停止同資金費率(requestRows); 不合格之日檔為invalidResponse
        let o = { timeZone: 'UTC', timeRequestGap: 0 }
        let range = ['2024-01-30T00:00:00', '2024-02-02T23:59:59']
        script = [{ pass: true }, ...Array(4).fill({ status: 500 })]
        let r = await quiet(() => downloadMetrics(ep(), SYM, ...range, o))
        assert.strictEqual(r, undefined)
        assert.deepStrictEqual(daysOf(reqs), ['2024-01-30', '2024-01-31', '2024-01-31', '2024-01-31', '2024-01-31'], '失敗之日後不再請求')
        assert.deepStrictEqual(waits, [1000, 3000, 9000])
        assert.deepStrictEqual(logs, [`can not get metrics-data for symbol[${SYM}] kind[httpError] status[500] code[null] attempts[4] day[2024-01-31]`])
        //5xx後成功
        reqs = []
        waits = []
        script = [{ status: 503 }]
        r = await downloadMetrics(ep(), SYM, ...range, o)
        assert.deepStrictEqual(r, rowsIn(Date.parse('2024-01-30T00:00:00Z'), Date.parse('2024-02-03T00:00:00Z') - 1).map((v) => recOf(v, 0)))
        assert.deepStrictEqual([waits, daysOf(reqs)], [[1000], ['2024-01-30', '2024-01-30', '2024-01-31', '2024-02-01', '2024-02-02']])
        //HTTP 200而非zip(代理之HTML): 每次嘗試各印一行, 用盡則失敗
        reqs = []
        logs = []
        script = Array(4).fill({ status: 200, body: '<html>proxy</html>' })
        r = await quiet(() => downloadMetrics(ep(), SYM, ...range, o))
        assert.strictEqual(r, undefined)
        assert.deepStrictEqual(logs, [
            ...Array(4).fill(`invalid metrics file for symbol[${SYM}] day[2024-01-30] reason[zip]`),
            `can not get metrics-data for symbol[${SYM}] kind[invalidResponse] status[200] code[null] attempts[4] day[2024-01-30]`,
        ])
        //HTTP 200之zip而CSV不合格(同時刻而值不同)一次, 重試後照常
        logs = []
        let bad = csvOf('2024-01-30').replace(/\n(2024-01-30 00:05:00,[^\n]*)/, (m0, l) => `\n${l}\n${l.replace(/,[^,]*$/, ',9.99')}`)
        assert.notStrictEqual(bad, csvOf('2024-01-30'), '前提: 已植入衝突之列')
        script = [{ status: 200, body: makeZip([{ name: 'x.csv', data: bad }]) }]
        r = await quiet(() => downloadMetrics(ep(), SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', o))
        assert.strictEqual(r.length, 288)
        assert.deepStrictEqual(logs, [`invalid metrics file for symbol[${SYM}] day[2024-01-30] reason[conflict]`])
        //418: 不重試、停止; 429之Retry-After超過上限: 不重試、停止; 403: 用盡重試後停止
        for (let [s, n, kind] of [[{ status: 418 }, 1, 'banned'], [{ status: 429, headers: { 'Retry-After': '120' } }, 1, 'rateLimited'], [{ status: 403 }, 4, 'blocked']]) {
            reqs = []
            logs = []
            script = Array(n).fill(s)
            r = await quiet(() => downloadMetrics(ep(), SYM, ...range, o))
            assert.strictEqual(r, undefined, kind)
            assert.strictEqual(reqs.length, n, `${kind} 請求數`)
            assert.ok(logs[logs.length - 1].includes(`kind[${kind}]`), kind)
        }
        //useShowLog: 重試之訊息(含日期, 不含網址)
        reqs = []
        logs = []
        waits = []
        script = [{ status: 502 }]
        await quiet(() => downloadMetrics(ep(), SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', { ...o, useShowLog: true }))
        assert.deepStrictEqual(logs, [
            `get metrics-data for symbol[${SYM}] day[2024-01-30] retry 1/3 after 1000ms, kind[httpError] status[502]`,
            `get metrics-data for symbol[${SYM}] days[1] files[1] missing[0] n[288]`,
        ])
    })

    it('M4 頻率: 相鄰兩次請求自前一次結束相隔timeRequestGap(預設100); 0為不等; 與資金費率之節制狀態與佇列分開; 同時進行之呼叫排隊逐一送出', async function() {
        //W28: 行程內之節制(paceRequest之metrics佇列)
        await downloadMetrics(ep(), SYM, '2024-01-29T00:00:00', '2024-01-31T23:59:59', { timeZone: 'UTC' })
        assert.deepStrictEqual(waits, [100, 100])
        assert.deepStrictEqual(reqs.map((q, i) => (i === 0 ? 0 : q.at - reqs[i - 1].at)), [0, 100, 100])
        reqs = []
        waits = []
        dm.metricsPace.last = null
        await downloadMetrics(ep(), SYM, '2024-01-29T00:00:00', '2024-01-31T23:59:59', { timeZone: 'UTC', timeRequestGap: '0' })
        assert.deepStrictEqual(waits, [], '0不等(數字字串轉數值)')
        //資金費率之節制狀態不影響metrics; metrics之狀態不影響資金費率
        waits = []
        dm.metricsPace.last = null
        fundingPace.last = Date.now()
        await downloadMetrics(ep(), SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', { timeZone: 'UTC' })
        assert.deepStrictEqual(waits, [], '資金費率剛請求過, metrics不等')
        fundingPace.last = null
        dm.metricsPace.last = Date.now()
        await quiet(() => WDwdataBinance().downloadFunding(`${ep()}/funding`, SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', { timeZone: 'UTC', retryTimes: 0 }))
        assert.deepStrictEqual(waits, [], 'metrics剛請求過, 資金費率不等')
        //同時進行之兩次呼叫: 第一個請求被扣住期間, 第二個呼叫之請求不送出(否定斷言之觀察窗)
        reqs = []
        waits = []
        dm.metricsPace.last = null
        script = [{ hold: true }]
        let p1 = downloadMetrics(ep(), SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', { timeZone: 'UTC' })
        await arrive(1)
        let p2 = downloadMetrics(ep(), SYM, '2024-01-31T00:00:00', '2024-01-31T23:59:59', { timeZone: 'UTC' })
        await new Promise((resolve) => setTimeout(resolve, 300))
        assert.strictEqual(reqs.length, 1, '扣住期間不送出第二個請求')
        held.shift()()
        let [a, b] = await Promise.all([p1, p2])
        assert.deepStrictEqual([a.length, b.length, daysOf(reqs)], [288, 288, ['2024-01-30', '2024-01-31']])
        assert.deepStrictEqual(waits, [100])
        //佇列分開: 資金費率之請求被扣住期間, metrics之請求照常送出
        reqs = []
        dm.metricsPace.last = null
        fundingPace.last = null
        script = [{ hold: true }]
        let pf = quiet(() => WDwdataBinance().downloadFunding(`${ep()}/funding`, SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', { timeZone: 'UTC', retryTimes: 0 }))
        await arrive(1)
        let pm = downloadMetrics(ep(), SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', { timeZone: 'UTC' })
        let arrived = await Promise.race([arrive(2).then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 5000))])
        assert.strictEqual(arrived, true, '資金費率之請求未完成前, metrics之請求已送出')
        assert.strictEqual((await pm).length, 288)
        held.shift()()
        assert.strictEqual(await pf, undefined, '前提: 資金費率之請求為本機之404')
    })

    it('M5 端點: 路徑末尾之/可有可無; 端點之查詢字串照送、#以後不送; 帳密以Authorization送出; 訊息與回傳不含網址、帳密與權杖', async function() {
        //W28、W24: 網址之組成與請求之標頭; 訊息不帶網址
        let e = `http://user:SECRET-PW@127.0.0.1:${port}/m/?token=SECRET-TK#frag`
        script = [{ pass: true }, ...Array(4).fill({ status: 500 })]
        let r = await quiet(() => dm.downloadMetricsDetail(e, SYM, '2024-01-30T00:00:00', '2024-01-31T23:59:59', { timeZone: 'UTC', timeRequestGap: 0, useShowLog: true }))
        assert.deepStrictEqual(reqs[0].raw, `/m/${SYM}/${SYM}-metrics-2024-01-30.zip?token=SECRET-TK`, '端點之查詢字串照送, 不另接字元')
        assert.strictEqual(reqs[0].headers.authorization, `Basic ${Buffer.from('user:SECRET-PW').toString('base64')}`)
        assert.strictEqual(r.result, undefined)
        assert.ok(logs.length > 0, '前提: 有訊息')
        assert.ok(logs.every((l) => !l.includes('SECRET') && !l.includes('127.0.0.1')), '訊息不含網址、帳密與權杖')
        assert.ok(!JSON.stringify(r).includes('SECRET'), '回傳不含帳密與權杖')
        //路徑末尾有/而無查詢字串者(無/者見M1)
        reqs = []
        await downloadMetrics(`http://127.0.0.1:${port}/m/`, SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', { timeZone: 'UTC' })
        assert.deepStrictEqual(reqs.map((q) => q.raw), [`/m/${SYM}/${SYM}-metrics-2024-01-30.zip`])
    })

    it('M5b 端點格式不正(前置空白、缺//、三個/、路徑含空白、尾端換行)者各函數皆拒而不請求; 正常寫法(大寫協定)照送', async function() {
        //W30、W22: 端點之判定與資金費率為同一函數
        let msg = 'invalid endpoint: must be an http or https URL'
        let fdData = path.join(fdRoot, 'm5b')
        for (let v of [` http://127.0.0.1:${port}/m`, `http:127.0.0.1:${port}/m`, `http:///127.0.0.1:${port}/m`, `http://127.0.0.1:${port}/x y`, `http://127.0.0.1:${port}/m\n`]) {
            await assert.rejects(downloadMetrics(v, SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', {}), (e) => e.message === msg, JSON.stringify(v))
            await assert.rejects(saveMetrics('BTC', 'metrics', v, SYM, { fdData }), (e) => e.message === msg, JSON.stringify(v))
            assert.throws(() => WDwdataBinance().syncMetrics('BTC', 'metrics', v, SYM, { fdData }), (e) => e.message === msg, JSON.stringify(v))
        }
        assert.deepStrictEqual([reqs.length, fs.existsSync(fdData)], [0, false])
        let r = await downloadMetrics(`HTTP://127.0.0.1:${port}/m`, SYM, '2024-01-30T00:00:00', '2024-01-30T23:59:59', { timeZone: 'UTC' })
        assert.deepStrictEqual([r.length, reqs.map((q) => q.raw)], [288, [`/m/${SYM}/${SYM}-metrics-2024-01-30.zip`]])
    })

    it('M6 saveMetrics首次: 自dayStart(依時區之00:00)起逐日取至現在之前一日, 依台北之月寫入月檔(各欄為原字串), 資料夾為<type>/metrics; 無檔之日列於missingDays', async function() {
        //W29: 落檔之格式、分月、回傳
        let fdData = path.join(fdRoot, 'm6')
        let r = await WDwdataBinance().saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        let s = Date.parse('2024-01-29T16:00:00Z')
        let exp = rowsIn(s, NOW0)
        assert.deepStrictEqual(daysOf(reqs), ['2024-01-29', '2024-01-30', '2024-01-31', '2024-02-01', '2024-02-02', '2024-02-03', '2024-02-04'])
        let files = filesOf(exp)
        assert.deepStrictEqual(Object.keys(files), ['20240101000000', '20240201000000'], '前提: 跨台北之月')
        assert.deepStrictEqual(readDir(fdOf(fdData)), files)
        assert.deepStrictEqual(r, {
            fd: fdOf(fdData),
            timeFrom: '2024-01-30T00:00:00',
            timeLast: isoIn(exp[exp.length - 1].timeMs, 480),
            added: exp.length,
            segments: Object.keys(files).map((tag) => ({ tag, n: files[tag].split('\n').length, added: files[tag].split('\n').length })),
            complete: true,
            missingDays: ['2024-02-01', '2024-02-04'],
        })
        assert.ok(files['20240101000000'].includes(', , '), '前提: 含空欄')
        assert.ok(files['20240201000000'].includes(', 0E-8, '), '前提: 含0E-8')
        assert.deepStrictEqual(waits, Array(6).fill(100), '逐日請求之間隔')
    })

    it('M7 續抓: 自已存之末列所在之UTC日起(含)請求, 已存者不重複; 無新列時不寫檔(修改時間不變); 新發布之日併入; 越過之無檔之日不再請求', async function() {
        //W29: 續抓之起點與併入
        let fdData = path.join(fdRoot, 'm7')
        await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        let fd = fdOf(fdData)
        let before = readDir(fd)
        let mt = fs.readdirSync(fd).map((n) => fs.statSync(path.join(fd, n)).mtimeMs)
        reqs = []
        let r = await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        assert.deepStrictEqual(daysOf(reqs), ['2024-02-03', '2024-02-04'], '自末列所在之日起')
        assert.deepStrictEqual(r, { fd, timeFrom: isoIn(Date.parse('2024-02-03T23:55:00Z'), 480), timeLast: isoIn(Date.parse('2024-02-03T23:55:00Z'), 480), added: 0, segments: [], complete: true, missingDays: ['2024-02-04'] })
        assert.deepStrictEqual(readDir(fd), before)
        assert.deepStrictEqual(fs.readdirSync(fd).map((n) => fs.statSync(path.join(fd, n)).mtimeMs), mt, '修改時間不變')
        //02-04發布、現在前進一日: 併入02-04(跨入台北之02-05)
        published.add('2024-02-04')
        setNow(NOW0 + DAY)
        reqs = []
        r = await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        assert.deepStrictEqual(daysOf(reqs), ['2024-02-03', '2024-02-04', '2024-02-05'])
        assert.deepStrictEqual([r.added, r.complete, r.missingDays], [288, true, ['2024-02-05']])
        assert.deepStrictEqual(readDir(fd), filesOf(rowsIn(Date.parse('2024-01-29T16:00:00Z'), NOW0 + DAY)))
        assert.ok(!daysOf(reqs).includes('2024-02-01'), '已越過之無檔之日不再請求(已知限制)')
    })

    it('M8 中途失敗: 失敗之日之前各日照存(自起點連續), complete為false並列failed; 下次自新的末列續抓, 結果同一次取完', async function() {
        //W29: 完整性
        let fdData = path.join(fdRoot, 'm8')
        script = [{ pass: true }, { pass: true }, { status: 500 }]
        let startNow = Date.now()
        let r = await quiet(() => saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30', retryTimes: 0 }))
        assert.strictEqual(r.complete, false)
        assert.deepStrictEqual(r.failed, [{ ts: '2024-01-31T08:00:00', te: isoIn(startNow, 480), kind: 'httpError', httpStatus: 500, code: null, attempts: 1, day: '2024-01-31' }])
        assert.strictEqual(r.missingDays, undefined)
        assert.deepStrictEqual(readDir(fdOf(fdData)), filesOf(rowsIn(Date.parse('2024-01-29T16:00:00Z'), Date.parse('2024-01-31T00:00:00Z') - 1)))
        assert.ok(logs.includes(`can not get metrics-data for symbol[${SYM}] kind[httpError] status[500] code[null] attempts[1] day[2024-01-31]`))
        reqs = []
        r = await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        assert.deepStrictEqual(daysOf(reqs)[0], '2024-01-30', '自末列所在之日起')
        assert.strictEqual(r.complete, true)
        assert.deepStrictEqual(readDir(fdOf(fdData)), filesOf(rowsIn(Date.parse('2024-01-29T16:00:00Z'), NOW0)))
    })

    it('M9 寫檔失敗: 失敗之月及其後之月皆不寫, 列為saveError; 排除後下次續抓; 不留暫存檔', async function() {
        //W29: 寫檔失敗之處置
        let fdData = path.join(fdRoot, 'm9')
        let fd = fdOf(fdData)
        fs.mkdirSync(path.join(fd, '20240101000000.csv', 'x'), { recursive: true })
        let startNow = Date.now()
        let r = await quiet(() => saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' }))
        assert.strictEqual(r.complete, false)
        assert.deepStrictEqual(r.segments, [])
        assert.deepStrictEqual(r.failed, [{ ts: '2024-01-30T00:00:00', te: isoIn(startNow, 480), kind: 'saveError', httpStatus: null, code: null, attempts: 0, day: null }])
        //W42: 印出寫檔失敗(月檔名稱不含根資料夾之路徑)
        assert.deepStrictEqual(logs.filter((v) => v.startsWith('can not save file')), ['can not save file BTC/metrics/metrics/20240101000000.csv (Error EISDIR)'])
        assert.strictEqual(fs.existsSync(path.join(fd, '20240201000000.csv')), false, '其後之月不寫')
        assert.deepStrictEqual(fs.readdirSync(fd).filter((n) => n.endsWith('.tmp')), [], '不留暫存檔')
        fs.rmSync(path.join(fd, '20240101000000.csv'), { recursive: true })
        r = await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        assert.strictEqual(r.complete, true)
        assert.deepStrictEqual(readDir(fd), filesOf(rowsIn(Date.parse('2024-01-29T16:00:00Z'), NOW0)))
    })

    it('M10 不合格之月檔: 比合格之最新月檔新者重抓覆寫; 取完、有取得且整月在起點之後而無列者刪除(未取得任何列時不刪); 較舊者不動而readMetrics拋錯', async function() {
        //W29: 不合格之月檔之處置
        let fdData = path.join(fdRoot, 'm10')
        let fd = fdOf(fdData)
        await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        let full = readDir(fd)
        //較新之月檔不合格: 自1月之末列續抓並覆寫2月
        fs.appendFileSync(path.join(fd, '20240201000000.csv'), '\ngarbage')
        reqs = []
        let r = await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        assert.strictEqual(daysOf(reqs)[0], '2024-01-31', '自1月末列所在之UTC日起')
        assert.strictEqual(r.complete, true)
        assert.deepStrictEqual(readDir(fd), full)
        //整月無列之不合格月檔(3月): 未取得任何列時不刪; 有取得時刪除
        fs.writeFileSync(path.join(fd, '20240301000000.csv'), 'garbage')
        script = [{ status: 404 }, { status: 404 }]
        r = await quiet(() => saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' }))
        assert.deepStrictEqual([r.complete, r.added, fs.existsSync(path.join(fd, '20240301000000.csv'))], [true, 0, true], '未取得任何列時不刪')
        assert.deepStrictEqual(logs, [`no metrics file for symbol[${SYM}] days[2] from[2024-02-03] to[2024-02-04]`], 'saveMetrics亦印無檔之行')
        r = await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        assert.deepStrictEqual([r.complete, fs.existsSync(path.join(fd, '20240301000000.csv'))], [true, false], '有取得時刪除')
        assert.deepStrictEqual(readDir(fd), full)
        //較舊之月檔不合格: saveMetrics不動, readMetrics拋錯(含檔名)
        fs.appendFileSync(path.join(fd, '20240101000000.csv'), '\ngarbage')
        let jan = fs.readFileSync(path.join(fd, '20240101000000.csv'), 'utf8')
        await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        assert.strictEqual(fs.readFileSync(path.join(fd, '20240101000000.csv'), 'utf8'), jan, '較舊者不動')
        assert.throws(() => WDwdataBinance().readMetrics(fdData, 'BTC', 'metrics'), (e) => e.message === 'invalid metrics file: 20240101000000.csv')
        //無合格之月檔而起點(dayStart)晚於不合格月檔之月首: 該月未被本次涵蓋整月, 不刪
        let fdData2 = path.join(fdRoot, 'm10b')
        let fd2 = fdOf(fdData2)
        fs.mkdirSync(fd2, { recursive: true })
        fs.writeFileSync(path.join(fd2, '20240101000000.csv'), 'garbage')
        r = await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData: fdData2, dayStart: '2024-02-03' })
        assert.deepStrictEqual([r.complete, r.added > 0, fs.readFileSync(path.join(fd2, '20240101000000.csv'), 'utf8')], [true, true, 'garbage'], '起點之前之月檔不刪')
    })

    it('M10c 不合格之月檔: 本次未取完(其後之日失敗)時, 即使已取得之日有列, 整月無列之較新不合格月檔亦不刪', async function() {
        //W29: 刪除須本次取完(同W19); 資金費率之對應案見api-funding
        let fdData = path.join(fdRoot, 'm10c')
        let fd = fdOf(fdData)
        await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        fs.writeFileSync(path.join(fd, '20240301000000.csv'), 'garbage')
        reqs = []
        script = [{ pass: true }, { status: 500 }] //續抓自02-03(有檔)起, 02-04回500
        let r = await quiet(() => saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30', retryTimes: 0 }))
        assert.deepStrictEqual(daysOf(reqs), ['2024-02-03', '2024-02-04'], '前提: 02-03取得、02-04失敗')
        assert.deepStrictEqual([r.complete, r.failed[0].day], [false, '2024-02-04'])
        assert.strictEqual(fs.readFileSync(path.join(fd, '20240301000000.csv'), 'utf8'), 'garbage', '未取完: 不刪')
    })

    it('M11 readMetrics: 與downloadMetrics(同一區間、同時區)逐筆相同; 資料夾不存在為[]; 以不同之時區讀取即拋錯', async function() {
        //W30: readMetrics
        let fdData = path.join(fdRoot, 'm11')
        await saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-30' })
        let rd = WDwdataBinance().readMetrics(fdData, 'BTC', 'metrics')
        let dl = await downloadMetrics(ep(), SYM, '2024-01-30T00:00:00', '2024-02-05T23:59:59', { timeZone: 'Asia/Taipei' })
        assert.strictEqual(rd.length, rowsIn(Date.parse('2024-01-29T16:00:00Z'), NOW0).length)
        assert.deepStrictEqual(rd, dl)
        assert.deepStrictEqual(sm.readMetrics(fdData, 'BTC', 'none'), [])
        assert.throws(() => sm.readMetrics(fdData, 'BTC', 'metrics', { timeZone: 'UTC' }), (e) => e.message === 'invalid metrics file: 20240101000000.csv')
    })

    it('M12 syncMetrics: run即呼叫saveMetrics(執行參數為轉換後之數值)並寫入; useShowLog印執行與完成; 前一輪未結束時略過該次觸發', async function() {
        //W30: syncMetrics
        let fdData = path.join(fdRoot, 'm12')
        let si = globalThis.setInterval
        let ci = globalThis.clearInterval
        let ticks = []
        let delays = []
        globalThis.setInterval = (fn, ms) => {
            ticks.push(fn)
            delays.push(ms)
            return 1
        }
        let cleared = []
        globalThis.clearInterval = (t) => cleared.push(t)
        let log = console.log
        let seen = []
        let finN = 0
        let wake = null
        console.log = (...a) => {
            seen.push(a.join(' '))
            if (a[0] === 'syncMetrics finish') {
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
        script = [{ hold: true }]
        try {
            let p = WDwdataBinance().syncMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-02-03', timeRequestGap: '0', timeSyncInterval: '600000', useShowLog: true })
            p.run()
            await arrive(1)
            ticks[0]()
            ticks[0]()
            //否定斷言之觀察窗: 第一輪之請求被扣住期間, 兩次觸發皆不得再送請求
            await new Promise((resolve) => setTimeout(resolve, 300))
            assert.strictEqual(reqs.length, 1)
            held.shift()()
            await finished(1)
            assert.deepStrictEqual(daysOf(reqs), ['2024-02-02', '2024-02-03', '2024-02-04'])
            assert.deepStrictEqual(waits, [], 'timeRequestGap為0(數字字串轉數值)')
            ticks[0]()
            await finished(2)
            assert.deepStrictEqual(daysOf(reqs).slice(3), ['2024-02-03', '2024-02-04'], '完成後之觸發再執行(續抓)')
            p.stop()
        }
        finally {
            console.log = log
            globalThis.setInterval = si
            globalThis.clearInterval = ci
        }
        assert.deepStrictEqual(delays, [600000])
        assert.deepStrictEqual(cleared, [1])
        assert.deepStrictEqual(sm.readMetrics(fdData, 'BTC', 'metrics'), rowsIn(Date.parse('2024-02-02T16:00:00Z'), NOW0).map((v) => recOf(v, 480)))
        assert.ok(seen[0].startsWith('syncMetrics run...'))
        assert.ok(seen.includes('get BTC metrics metrics [2024-02-03T00:00:00] -> [now] downloading...'))
    })

    it('M13 彙整: 由已存之metrics彙整之台北1day各根之開始時間, 同saveData合併K線(8hr合併)之各根; 各根之值為根內最晚有值者', async function() {
        //W31: 各根之界線同一組 interval、opt 之 saveData 之K線(接縫走真實之存與讀)
        let fdData = path.join(fdRoot, 'm13')
        let opt = { fdData, dayStart: '2024-01-30', timeZone: 'Asia/Taipei' }
        await saveMetrics('BTC', 'metrics', ep(), SYM, opt)
        let k = await quiet(() => saveData('BTC', 'price', `http://127.0.0.1:${port}/api/v3/klines`, SYM, '1day', opt))
        let fdk = k.aggregate.fd
        let opens = fs.readdirSync(fdk).filter((n) => n.endsWith('.csv')).sort()
            .flatMap((n) => fs.readFileSync(path.join(fdk, n), 'utf8').split('\n').filter((l) => l !== '').map((l) => l.split(', ')[0]))
        let rs = sm.readMetrics(fdData, 'BTC', 'metrics')
        let bars = WDwdataBinance().aggregateMetrics(rs, '1day', opt)
        assert.ok(opens.length >= 6, '前提: 合併出多根日線')
        assert.deepStrictEqual(bars.map((v) => v.time), opens)
        //各根: 筆數與最晚一筆; 各欄為根內最晚有值者(以對照重算)
        for (let b of bars) {
            let ins = rs.filter((v) => v.timeMs >= b.timeMs && v.timeMs < b.timeMs + DAY)
            assert.deepStrictEqual([b.count, b.timeLastMs], [ins.length, ins[ins.length - 1].timeMs], b.time)
            for (let key of KEYS) {
                let has = ins.filter((v) => v[key] !== null)
                assert.strictEqual(b[key], has.length > 0 ? has[has.length - 1][key] : null, `${b.time} ${key}`)
            }
        }
        //前提: 有根之最晚一筆某欄為空(取更早者)
        assert.ok(bars.some((b) => {
            let ins = rs.filter((v) => v.timeMs >= b.timeMs && v.timeMs < b.timeMs + DAY)
            return KEYS.some((key) => ins[ins.length - 1][key] === null)
        }), '前提: 末筆有空欄之根')
    })

    it('M15 資料夾建不起來(fdData指向一般檔案、上層為檔案): 於任何請求之前以固定訊息 reject(不帶路徑, 錯誤碼於 code), 該檔不變; 全部之日皆無檔時資料夾已建而內無月檔', async function() {
        //W36: 比照 saveData; 修前送出全部請求後才以 saveError 列於 failed
        let fp = path.join(fdRoot, 'm15.txt')
        fs.writeFileSync(fp, 'x', 'utf8')
        for (let fdData of [fp, path.join(fp, 'sub')]) {
            reqs = []
            await assert.rejects(saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-29' }), (err) => {
                assert.deepStrictEqual([err.message, typeof err.code], ['failed to create the data folder', 'string'])
                return true
            })
            assert.strictEqual(reqs.length, 0)
        }
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), 'x')
        published = new Set()
        let fdData = path.join(fdRoot, 'm15')
        let r = await quiet(() => saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-02-03' }))
        assert.deepStrictEqual([r.added, r.segments, fs.readdirSync(fdOf(fdData))], [0, [], []])
    })

    it('M14 讀不到最新之月檔(狀態、大小、內容)或列舉資料夾失敗: saveMetrics 於任何連網之前以固定訊息 reject, 各月檔不變(交易所已不提供之日不遺失); readMetrics 以同一訊息拋出; 恢復後照常續抓', async function() {
        //W43(W29、W30): 當成不合格者會自較舊之末列重抓, 並以本次取得者覆寫該月檔
        let fdData = path.join(fdRoot, 'm14')
        let fd = fdOf(fdData)
        let go = () => quiet(() => saveMetrics('BTC', 'metrics', ep(), SYM, { fdData, dayStart: '2024-01-29' }))
        await go()
        let fp = path.join(fd, '20240201000000.csv')
        let before = snap(fd)
        assert.deepStrictEqual(Object.keys(before), ['20240101000000.csv', '20240201000000.csv'], '前提: 兩個月')
        let rows0 = sm.readMetrics(fdData, 'BTC', 'metrics')
        published.delete('2024-02-02') //交易所已不提供之日
        for (let [fn, p, msg] of [['lstatSync', fp, 'failed to read the state of a data file'], ['statSync', fp, 'failed to read the state of a data file'], ['readFileSync', fp, 'failed to read a data file'], ['readdirSync', fd, 'failed to read the data folder']]) {
            for (let code of ['EPERM', 'EBUSY']) {
                reqs = []
                let w = await withFault([{ fn, fp: p, code }], go)
                assert.deepStrictEqual([w.hits, w.r, w.err && w.err.message, w.err && w.err.code, daysOf(reqs)], [[1], undefined, msg, code, []], `saveMetrics ${fn} ${code}`)
                assert.deepStrictEqual(snap(fd), before, `${fn} ${code} 月檔不變`)
                let q = withFault([{ fn, fp: p, code }], () => sm.readMetrics(fdData, 'BTC', 'metrics'))
                assert.deepStrictEqual([q.hits, q.r, q.err && q.err.message, q.err && q.err.code], [[1], undefined, msg, code], `readMetrics ${fn} ${code}`)
            }
        }
        let r = await go()
        assert.deepStrictEqual([r.complete, daysOf(reqs)[0]], [true, '2024-02-03'], '恢復後: 自已存之末列所在日續抓')
        assert.deepStrictEqual(sm.readMetrics(fdData, 'BTC', 'metrics'), rows0)
    })

})
