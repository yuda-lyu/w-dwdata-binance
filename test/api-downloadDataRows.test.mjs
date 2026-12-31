import assert from 'assert/strict'
import fs from 'fs'
import http from 'http'
import path from 'path'
import { format } from 'util'
import timers from '../src/timers.mjs'
import downloadData from '../src/downloadData.mjs'
import saveData from '../src/saveData.mjs'
import { install, uninstall } from './tools/fakeClock.mjs'


//規格: sgud/rule/rulebook_kline.md W13(無效之回應重試, 用盡才回報)、W14(回應之列之形狀); sgud/rule/rulebook_time.md W41(未收棒與否以毫秒比較); README〈Retry, pending data and missing bars〉
//全程只連本機假交易所; 重試之等待由 timers.sleep 注入(只記錄)

let fdRoot = path.resolve('./test/_tmp/api-downloadDataRows')
let script = [] //依序回應之內容(回應皆為200), 用完後回空陣列
let nReq = 0
let waits = []
let server = null
let ep = () => `http://127.0.0.1:${server.address().port}/api/v3/klines`
let sleepReal = timers.sleep

let T = Date.UTC(2023, 10, 14)
let H4 = 4 * 3600 * 1000

//row, 合格之一列(12欄, 各值相異)
let row = (o = T, c = o + H4 - 1) => [o, '1.5', '2.5', '0.5', '1.25', '3', c, '4', 5, '6', '7', '0']
//withAt, 將合格之列之第i欄換為v
let withAt = (i, v) => row().map((x, k) => (k === i ? v : x))

//call, 呼叫downloadData, 回傳 { r, logs }
let call = async (opt = {}) => {
    let logs = []
    let log = console.log
    console.log = (...a) => logs.push(format(...a))
    try {
        let r = await downloadData(ep(), 'TESTUSDT', '2023-11-14', '2023-11-15', '4h', { timeZone: 'UTC', ...opt })
        return { r, logs }
    }
    finally {
        console.log = log
    }
}

//SPACED, 前後帶空白或換行之數值字串
let SPACED = [' 1', '1\n'] //各種空白見unit-klineNum KN2

//BADS, 不合格之列
let BADS = [
    ['空列', []],
    ['7欄', row().slice(0, 7)],
    ['10欄', row().slice(0, 10)],
    ['開盤時間非時間戳', withAt(0, 'abc')],
    ['開盤時間為負', withAt(0, -1)],
    ['收盤時間為null', withAt(6, null)],
    ['收盤時間為小數', withAt(6, T + 0.5)],
    ...[1, 2, 3, 4, 5].flatMap((i) => [[`第${i}欄為null`, withAt(i, null)], [`第${i}欄為空字串`, withAt(i, '')], [`第${i}欄非數字`, withAt(i, 'x')], [`第${i}欄為NaN字樣`, withAt(i, 'NaN')]]),
    ...[7, 8, 9, 10].flatMap((i) => [[`第${i}欄為null`, withAt(i, null)], [`第${i}欄為空字串`, withAt(i, '')], [`第${i}欄為空白`, withAt(i, ' ')]]),
    ...[1, 2, 3, 4, 5, 7, 8, 9, 10].flatMap((i) => SPACED.map((v) => [`第${i}欄為${JSON.stringify(v)}`, withAt(i, v)])),
    ...[0, 6].flatMap((i) => [' ', '\n'].flatMap((c) => [[`第${i}欄之時間戳前帶${JSON.stringify(c)}`, withAt(i, `${c}${row()[i]}`)], [`第${i}欄之時間戳後帶${JSON.stringify(c)}`, withAt(i, `${row()[i]}${c}`)]])),
]


describe('api-downloadDataRows', function() {

    before(async function() {
        timers.sleep = async (ms) => {
            waits.push(ms)
        }
        fs.rmSync(fdRoot, { recursive: true, force: true })
        server = http.createServer((req, res) => {
            nReq++
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify(script.length > 0 ? script.shift() : []))
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    })

    beforeEach(function() {
        script = []
        nReq = 0
        waits = []
    })

    after(async function() {
        timers.sleep = sleepReal
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
        fs.rmSync(fdRoot, { recursive: true, force: true })
        let fdTmp = path.dirname(fdRoot)
        try {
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

    it('RW1 含任一不合格之列(欄數不足、時間非時間戳、開高低收量非數字、其餘欄為空)之回應同其他無效回應: 重試後取得合格者即用之', async function() {
        //W13、W14: 修前此類回應不重試, 或寫成空欄之列
        for (let [nm, bad] of BADS) {
            //不合格之列在合格者之後: 須逐列檢查
            script = [[row(), bad], [row()]]
            nReq = 0
            waits = []
            let { r } = await call()
            assert.equal(r, '2023-11-14T00:00:00, 1.5, 2.5, 0.5, 1.25, 3, 2023-11-14T03:59:59, 4, 5, 6, 7', nm)
            assert.deepEqual([nReq, waits], [2, [1000]], nm)
        }
    })

    it('RW2 重試用盡仍不合格: 共1+retryTimes次, 回undefined; 每次印一行, 用盡印一行彙整(kind為invalidResponse), 最後印url與無數據', async function() {
        //W14: 彙整行與其餘失敗之種類、downloadFunding、downloadMetrics相同
        let bad = [row().slice(0, 7)]
        script = [bad, bad, bad, bad]
        let { r, logs } = await call()
        assert.equal(r, undefined)
        assert.deepEqual([nReq, waits], [4, [1000, 3000, 9000]])
        assert.deepEqual(logs.slice(0, 4), Array.from({ length: 4 }, () => 'invalid response for symbol[TESTUSDT]'))
        assert.equal(logs.length, 7, JSON.stringify(logs))
        assert.equal(logs[4], 'can not get k-data for symbol[TESTUSDT] kind[invalidResponse] status[200] code[null] attempts[4]')
        assert.ok(logs[5].startsWith(`url ${ep()}?symbol=TESTUSDT&`), logs[5])
        assert.equal(logs[6], 'invalid k-data for symbol[TESTUSDT]')
        //對照: 重試後取得合格者、合格而無數據者不印彙整行
        script = [bad, [row()]]
        assert.deepEqual((await call()).logs, ['invalid response for symbol[TESTUSDT]'])
        script = [[]]
        let { logs: ls } = await call()
        assert.deepEqual([ls.length, ls[0].startsWith('url '), ls[1]], [2, true, 'invalid k-data for symbol[TESTUSDT]'])
    })

    it('RW3 合格之列照收: 指數K線(量與成交金額等欄為0)、數值為數字型別、時間為數字字串、11欄、負值與指數寫法、第7~10欄為非數字之文字、第11欄為空', async function() {
        //README〈Premium index〉: 溢價指數之量等欄為0, 不得判為無效; W14: 第7~10欄只檢查不為空, 其後之欄不檢查
        let cases = [
            [[T, '-0.00043777', '0.00042008', '-0.00098395', '-0.00053575', '0', T + H4 - 1, '0', 720, '0', '0', '0'], '-0.00043777, 0.00042008, -0.00098395, -0.00053575, 0, 2023-11-14T03:59:59, 0, 720, 0, 0'],
            [[T, 1.5, 2.5, 0.5, 1.25, 0, T + H4 - 1, 0, 0, 0, 0, 0], '1.5, 2.5, 0.5, 1.25, 0, 2023-11-14T03:59:59, 0, 0, 0, 0'],
            [[String(T), '1', '2', '0', '1', '3', String(T + H4 - 1), '4', '5', '6', '7'], '1, 2, 0, 1, 3, 2023-11-14T03:59:59, 4, 5, 6, 7'],
            [[T, '1e-7', '2E-7', '0E-8', '1e-7', '3', T + H4 - 1, '4', 5, '6', '7', '0'], '1e-7, 2E-7, 0E-8, 1e-7, 3, 2023-11-14T03:59:59, 4, 5, 6, 7'],
            [[T, '84531.72000000', '84600', '-0.00098395', '1.e2', '+3', T + H4 - 1, '1e-7', 1e-7, '0E-8', '2.5E+3', '0'], '84531.72000000, 84600, -0.00098395, 1.e2, +3, 2023-11-14T03:59:59, 1e-7, 1e-7, 0E-8, 2.5E+3'],
            [[T, '1', '2', '0', '1', '3', T + H4 - 1, 'a', 'b', 'c', 'd', '0'], '1, 2, 0, 1, 3, 2023-11-14T03:59:59, a, b, c, d'], //第7~10欄只要求不為空
            [[T, '1', '2', '0', '1', '3', T + H4 - 1, ' a', 'b ', 'c c', '1 2', '0'], '1, 2, 0, 1, 3, 2023-11-14T03:59:59,  a, b , c c, 1 2'], //第7~10欄之非數值文字不看空白
            [[T, '1', '2', '0', '1', '3', T + H4 - 1, '4', 5, '6', '7', ''], '1, 2, 0, 1, 3, 2023-11-14T03:59:59, 4, 5, 6, 7'], //第11欄起不輸出, 不檢查
        ]
        for (let [v, exp] of cases) {
            script = [[v]]
            nReq = 0
            let { r } = await call()
            assert.equal(r, `2023-11-14T00:00:00, ${exp}`)
            assert.equal(nReq, 1)
        }
    })

    it('RW4 saveData: 重試用盡仍不合格者列於failed(invalidResponse, 1+retryTimes次), 不寫檔, 既有之檔原樣保留', async function() {
        let now = Date.UTC(2023, 10, 15, 6)
        let opt = { fdData: fdRoot, dayStart: '2023-11-14', timeZone: 'UTC', retryTimes: 2 }
        let fd = path.join(fdRoot, 'BTC', 'price', '4hr')
        let fp = path.join(fd, '20231114000000.csv')
        let log = console.log
        let logs = []
        console.log = (...a) => logs.push(format(...a))
        install(now)
        try {
            script = Array.from({ length: 3 }, () => [row().slice(0, 7)])
            let r = await saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', opt)
            //W14: 每次嘗試一行, 每段一行彙整
            assert.deepEqual(logs.filter((v) => v.startsWith('can not get k-data')), ['can not get k-data for symbol[TESTUSDT] kind[invalidResponse] status[200] code[null] attempts[3]'])
            assert.equal(logs.filter((v) => v === 'invalid response for symbol[TESTUSDT]').length, 3)
            assert.deepEqual(r.failed.map((v) => [v.kind, v.attempts, v.counted]), [['invalidResponse', 3, false]])
            assert.equal(fs.existsSync(fp), false)
            fs.mkdirSync(fd, { recursive: true })
            fs.writeFileSync(fp, 'old', 'utf8')
            script = Array.from({ length: 3 }, () => [[]])
            nReq = 0
            r = await saveData('BTC', 'price', ep(), 'TESTUSDT', '4hr', opt)
            assert.deepEqual([nReq, r.failed.map((v) => v.kind)], [3, ['invalidResponse']])
            assert.deepEqual([fs.readFileSync(fp, 'utf8'), fs.readdirSync(fd)], ['old', ['20231114000000.csv']])
        }
        finally {
            uninstall()
            console.log = log
        }
    })

    it('RW8 saveData合併: 下載收下之科學記號於合併亦收, 加總為十進位精確值', async function() {
        //W5、W14: 下載與合併為同一個數值判定(isKlineNum); 期望值為手算
        let H8 = 8 * 3600 * 1000
        let T0 = Date.UTC(2023, 11, 31, 16) //台北2024-01-01 00:00
        let nums = [
            ['1e-7', '2E-7', '0E-8', '1.5e-7', '3', '4e2', 5, '6.25', '1e-7'],
            ['1.5e-7', '3e-7', '1e-8', '2e-7', '1e-7', '1', 7, '0E-8', '2E-7'],
            ['2e-7', '0.00000025', '2e-8', '9e-8', '2.5E-7', '0.5', 9, '1e0', '0E-8'],
        ]
        let rows = nums.map((v, i) => [T0 + i * H8, ...v.slice(0, 5), T0 + (i + 1) * H8 - 1, ...v.slice(5), '0'])
        let log = console.log
        console.log = () => {}
        install(T0 + 4 * H8)
        try {
            let opt = { fdData: path.join(fdRoot, 'sci'), dayStart: '2024-01-01', timeZone: 'Asia/Taipei', retryTimes: 0 }
            script = [rows]
            let r = await saveData('BTC', 'price', ep(), 'TESTUSDT', '1day', opt)
            assert.deepEqual([r.failed, r.aggregate.missing.filter((v) => v.reason === 'invalidBase')], [undefined, []])
            let fps = fs.readdirSync(r.aggregate.fd)
            assert.equal(fps.length, 1)
            assert.equal(fs.readFileSync(path.join(r.aggregate.fd, fps[0]), 'utf8').split('\n')[0], '2024-01-01T00:00:00, 1e-7, 3e-7, 0E-8, 9e-8, 3.00000035, 2024-01-01T23:59:59, 401.5, 21, 7.25000000, 0.00000030')
        }
        finally {
            uninstall()
            console.log = log
        }
    })

    it('RW5 結束時間: 秋季重複之時段(America/New_York)之兩次01:30, 已收棒之列原樣保留, 未收棒之列為擷取時刻', async function() {
        //W41: 未收棒與否以毫秒比較; 修前以牆鐘字串比較, 第二次出現期間把已收棒之列截短至早於開始時間, 第一次出現期間漏判收盤於第二次出現者
        let U = (h, m, s = 0, ms = 0) => Date.UTC(2023, 10, 5, h, m, s, ms)
        let cases = [
            //[現在, 開盤, 收盤, 開始時間, 結束時間]
            [U(5, 30), U(5, 0), U(5, 14, 59, 999), '01:00:00', '01:14:59'], //第一次01:30, 已收棒
            [U(5, 30), U(5, 0), U(5, 59, 59, 999), '01:00:00', '01:30:00'], //第一次01:30, 未收棒
            [U(5, 30), U(5, 0), U(6, 14, 59, 999), '01:00:00', '01:30:00'], //第一次01:30, 未收棒而收盤之牆鐘(第二次之01:14:59)較小
            [U(6, 30), U(5, 40), U(5, 40, 59, 999), '01:40:00', '01:40:59'], //第二次01:30, 已收棒而收盤之牆鐘(第一次之01:40:59)較大
            [U(6, 30), U(6, 0), U(6, 14, 59, 999), '01:00:00', '01:14:59'], //第二次01:30, 已收棒
            [U(6, 30), U(6, 0), U(6, 59, 59, 999), '01:00:00', '01:30:00'], //第二次01:30, 未收棒
            [U(6, 30), U(6, 0), U(6, 30), '01:00:00', '01:30:00'], //收盤恰為現在
        ]
        for (let [i, [now, o, c, ts, te]] of cases.entries()) {
            script = [[row(o, c)]]
            install(now)
            try {
                let { r } = await call({ timeZone: 'America/New_York', useConvertToCsv: false })
                assert.deepEqual([r[0][0], r[0][6]], [`2023-11-05T${ts}`, `2023-11-05T${te}`], `第${i}案`)
            }
            finally {
                uninstall()
            }
        }
    })

    it('RW6 saveData: 現在落在長2小時之重複時段(Antarctica/Troll)之第二次出現時, 最新分段含現在', async function() {
        //W41: 分段列舉至起點晚於現在者為止, 以毫秒比較; 修前以牆鐘字串比較, 停在第一次出現之分段. 2023-10-29T01:00Z 由 03:00(+02) 回撥為 01:00(+00)
        let now = Date.UTC(2023, 9, 29, 1, 30) //第二次之01:30
        install(now)
        try {
            let r = await saveData('BTC', 'price', ep(), 'TESTUSDT', '1m', { fdData: path.join(fdRoot, 'troll'), dayStart: '2023-10-28', timeZone: 'Antarctica/Troll', useDryRun: true })
            assert.deepEqual([r.items[0].ts, r.items[0].te, r.items[0].reason], ['2023-10-29T02:00:00', '2023-10-29T02:59:59', 'latest'])
            assert.deepEqual([r.items[1].ts, r.items[1].reason], ['2023-10-29T01:00:00', 'notExist'])
        }
        finally {
            uninstall()
        }
        assert.equal(nReq, 0)
    })

    it('RW7 saveData: 現在恰為某分段之起點時該段列入(最新段), 早1毫秒者不列入', async function() {
        //W41: 分段列舉至起點晚於現在者為止, 起點等於現在者不算晚於
        let at = Date.UTC(2023, 9, 29, 2)
        for (let [i, [now, exp]] of [[at, '2023-10-29T02:00:00'], [at - 1, '2023-10-29T01:00:00']].entries()) {
            install(now)
            try {
                let r = await saveData('BTC', 'price', ep(), 'TESTUSDT', '1m', { fdData: path.join(fdRoot, `edge${i}`), dayStart: '2023-10-29', timeZone: 'UTC', useDryRun: true })
                assert.deepEqual([r.items[0].ts, r.items[0].reason], [exp, 'latest'])
            }
            finally {
                uninstall()
            }
        }
        assert.equal(nReq, 0)
    })

})
