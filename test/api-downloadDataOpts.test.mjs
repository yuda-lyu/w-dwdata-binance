import assert from 'assert'
import http from 'http'
import { format } from 'util'
import timers from '../src/timers.mjs'
import downloadData from '../src/downloadData.mjs'


//規格: sgud/rule/rulebook.md W40(選項之判讀: 決定資料口徑之鍵給了而無效即拒, 其餘給了而無效取預設並於debug警告)、W38(時間之年份上限)
//本檔釘住 downloadData 入口之選項: timeZone(資料口徑, 嚴格)、useConvertToCsv、useShowLog(一般鍵)之訊息、警告與生效; 全程只連本機假交易所

let reqs = [] //收到請求之路徑
let script = [] //假交易所依序回應之腳本, 用完後回 200 []
let waits = []
let sleepReal = timers.sleep
let server = null
let port = 0
let ep = () => `http://127.0.0.1:${port}/api/v3/klines`

let row = [1700000000000, '1.5', '2.5', '0.5', '1.25', '3', 1700000000000 + 14399999, '4', 5, '6', '7', '0']

//call, 呼叫downloadData並收集console.log之輸出
let call = async (opt, timeStart = '2023-11-14T00:00:00', timeEnd = '2023-11-15T00:00:00') => {
    let logs = []
    let logReal = console.log
    console.log = (...args) => {
        logs.push(format(...args)) //同console.log實際印出者(Error含堆疊)
    }
    let r
    let err = null
    try {
        r = await downloadData(ep(), 'TESTUSDT', timeStart, timeEnd, '4h', opt)
    }
    catch (e) {
        err = e
    }
    finally {
        console.log = logReal
    }
    return { r, err, logs }
}


describe('api-downloadDataOpts', function() {

    before(async function() {
        timers.sleep = async (ms) => {
            waits.push(ms)
        }
        server = http.createServer((req, res) => {
            reqs.push(req.url)
            let s = script.length > 0 ? script.shift() : { status: 200, body: [] }
            res.writeHead(s.status, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify(s.body))
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
        port = server.address().port
    })

    beforeEach(function() {
        reqs = []
        script = []
        waits = []
    })

    after(async function() {
        timers.sleep = sleepReal
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
    })

    it('DD1 timeZone給了而非非空字串: 以固定訊息拒絕(不回顯、不送請求); 未給取Asia/Taipei', async function() {
        //W40: timeZone決定時間標示與請求之起訖毫秒(資料口徑), 屬K3例外, 訊息 invalid opt.timeZone: must be a non-empty string
        for (let v of [123, '', true, {}, []]) {
            reqs = []
            let { err } = await call({ timeZone: v })
            assert.ok(err instanceof Error, String(v))
            assert.strictEqual(err.message, 'invalid opt.timeZone: must be a non-empty string', String(v))
            assert.strictEqual(reqs.length, 0, String(v))
        }
        //未給: 取Asia/Taipei(UTC+8), 請求之起訖毫秒為 2023-11-13T16:00:00Z 起
        script = [{ status: 200, body: [row] }]
        let { err } = await call({})
        assert.strictEqual(err, null)
        assert.strictEqual(reqs.length, 1)
        let q = new URL(`http://x${reqs[0]}`).searchParams
        assert.strictEqual(q.get('startTime'), String(Date.parse('2023-11-13T16:00:00Z')))
        assert.strictEqual(q.get('endTime'), String(Date.parse('2023-11-14T16:00:00Z')))
    })

    it('DD2 timeZone非本執行環境支援之時區名: 以固定訊息拒絕(不帶輸入值、不送請求)', async function() {
        //W40: 時區名之判定同getOffsets(checkZoneName), 非IANA名於任何連網之前拒
        for (let v of ['Foo/Bar', 'UTC+25', 'secret-zone-name']) {
            reqs = []
            let { err } = await call({ timeZone: v })
            assert.ok(err instanceof Error, v)
            assert.strictEqual(err.message, 'invalid opt.timeZone: must be an IANA time zone name on this runtime, e.g. \'Etc/GMT-8\'', v)
            assert.strictEqual(err.message.includes(v), false, v)
            assert.strictEqual(reqs.length, 0, v)
        }
    })

    it('DD3 useConvertToCsv、useShowLog給了而非布林: 取預設不拒絕, opt.debug為true時警告含tag、種類描述與預設; 合法不警告', async function() {
        //W40: 一般鍵給了而無效取預設; 警告 '[w-dwdata-binance downloadData] invalid opt.<鍵>: must be a boolean, using default <預設>'
        let msgs = []
        let funLog = (m) => msgs.push(m)
        script = [{ status: 200, body: [row] }]
        let { r, err } = await call({ timeZone: 'UTC', debug: true, funLog, useConvertToCsv: 'abc', useShowLog: 'abc' })
        assert.strictEqual(err, null)
        //useConvertToCsv無效取預設true: 回CSV文字
        assert.strictEqual(r, '2023-11-14T22:13:20, 1.5, 2.5, 0.5, 1.25, 3, 2023-11-15T02:13:19, 4, 5, 6, 7')
        assert.deepStrictEqual(msgs.filter((m) => m.includes('invalid opt.useConvertToCsv:')), ['[w-dwdata-binance downloadData] invalid opt.useConvertToCsv: must be a boolean, using default true'])
        assert.deepStrictEqual(msgs.filter((m) => m.includes('invalid opt.useShowLog:')), ['[w-dwdata-binance downloadData] invalid opt.useShowLog: must be a boolean, using default false'])
        //合法值不警告(同一行程同tag同鍵只警告一次, 故以新funLog比對須為空)
        let ok = []
        script = [{ status: 200, body: [row] }]
        await call({ timeZone: 'UTC', debug: true, funLog: (m) => ok.push(m), useConvertToCsv: false, useShowLog: true })
        assert.deepStrictEqual(ok.filter((m) => m.includes('invalid opt.use')), [])
    })

    it('DD4 useShowLog: 為true時重試之訊息輸出, 未給(預設false)與無效值不輸出; useConvertToCsv為false回陣列', async function() {
        //W40: useShowLog為一般布林鍵; true時requestKlines之log輸出 'get k-data for symbol[<symbol>] retry i/n after Nms, kind[..] status[..]'
        let line = 'get k-data for symbol[TESTUSDT] retry 1/3 after 1000ms, kind[httpError] status[500]'
        script = [{ status: 500, body: 'x' }, { status: 200, body: [row] }]
        let on = await call({ timeZone: 'UTC', useShowLog: true })
        assert.ok(on.logs.includes(line), JSON.stringify(on.logs))
        for (let v of [undefined, false, 'abc']) {
            script = [{ status: 500, body: 'x' }, { status: 200, body: [row] }]
            let off = await call(v === undefined ? { timeZone: 'UTC' } : { timeZone: 'UTC', useShowLog: v })
            assert.strictEqual(off.logs.includes(line), false, String(v))
            assert.strictEqual(typeof off.r, 'string', String(v))
        }
        //useConvertToCsv: false回各列之陣列(不轉CSV)
        script = [{ status: 200, body: [row] }]
        let arr = await call({ timeZone: 'UTC', useConvertToCsv: false })
        assert.deepStrictEqual(arr.r, [['2023-11-14T22:13:20', '1.5', '2.5', '0.5', '1.25', '3', '2023-11-15T02:13:19', '4', 5, '6', '7']])
    })

    it('DD5 回應各列之開盤與收盤時間須為0起之毫秒時間戳(整數): 0合法, 負數、過大、小數、非數字、空列者為無效回應(重試用盡即無數據); 時間戳為十進位數字字串者依其數值', async function() {
        //W13/W14: 各列須帶開盤與收盤時間(毫秒時間戳), 否則該回應無效而重試(避免空列被轉成現在時刻而寫出無資料之列; 重試見 api-downloadDataRows)
        let mk = (open, close) => [open, '1.5', '2.5', '0.5', '1.25', '3', close, '4', 5, '6', '7', '0']
        //界線: 開盤為0、收盤為0皆合法(0即1970-01-01T00:00:00Z)
        script = [{ status: 200, body: [mk(0, 14399999)] }]
        let a = await call({ timeZone: 'UTC' })
        assert.strictEqual(a.r, '1970-01-01T00:00:00, 1.5, 2.5, 0.5, 1.25, 3, 1970-01-01T03:59:59, 4, 5, 6, 7')
        script = [{ status: 200, body: [mk(1, 0)] }]
        let b = await call({ timeZone: 'UTC' })
        assert.strictEqual(b.r, '1970-01-01T00:00:00, 1.5, 2.5, 0.5, 1.25, 3, 1970-01-01T00:00:00, 4, 5, 6, 7')
        //上界: 9999-12-31T23:59:59.999Z(253402300799999)合法(收盤時間超過現在者取現在, 故只核對開頭), 其後1毫秒無效
        script = [{ status: 200, body: [mk(253402300799999, 253402300799999)] }]
        let c = await call({ timeZone: 'UTC' })
        assert.strictEqual(typeof c.r, 'string')
        assert.ok(c.r.startsWith('9999-12-31T23:59:59, 1.5, 2.5, 0.5, 1.25, 3, '), c.r)
        //數字字串(判定同wsemi之iseint): 依其數值換算, 不當成日期文字解析
        script = [{ status: 200, body: [mk('1700000000000', '1700014399999')] }]
        let d = await call({ timeZone: 'UTC' })
        assert.strictEqual(d.r, '2023-11-14T22:13:20, 1.5, 2.5, 0.5, 1.25, 3, 2023-11-15T02:13:19, 4, 5, 6, 7')
        //無效: 開盤或收盤為負數、超出時間戳範圍(含僅超過上界1毫秒)、小數、非數字、空列
        let bads = [mk(-1, 14399999), mk(1, -1), mk(1e17, 14399999), mk(1, 1e17), mk(253402300800000, 14399999), mk(1, 253402300800000), mk(1.5, 14399999), mk(1, 1.5), mk('abc', 14399999), mk(1, 'abc'), mk(null, 14399999), []]
        for (let i = 0; i < bads.length; i++) {
            script = [{ status: 200, body: [bads[i]] }]
            let { r, err, logs } = await call({ timeZone: 'UTC', retryTimes: 0 })
            assert.strictEqual(err, null, String(i))
            assert.strictEqual(r, undefined, String(i))
            //W14: 無效回應每次嘗試各印一行, 用盡另印一行彙整; 不印原始訊息與堆疊
            assert.strictEqual(logs.length, 4, `${i} ${JSON.stringify(logs)}`)
            assert.deepStrictEqual([logs[0], logs[1], logs[3]], ['invalid response for symbol[TESTUSDT]', 'can not get k-data for symbol[TESTUSDT] kind[invalidResponse] status[200] code[null] attempts[1]', 'invalid k-data for symbol[TESTUSDT]'], String(i))
            assert.ok(logs[2].startsWith('url http://127.0.0.1:'), logs[2])
        }
    })

    it('DD6 timeStart、timeEnd之年份超出9999者拒絕(帶時區偏移者以換算為UTC後之年份計), 不送請求; 9999年之末仍接受', async function() {
        //W38: 年份超出9999者拒絕(固定訊息, 不帶輸入值), 先於任何連網
        let msg = (k) => `invalid ${k}: must be a date or time string YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss[.SSS]] (a time may end with Z or an offset such as +08:00) from 1970-01-01T00:00:00Z to 9999-12-31T23:59:59.999Z`
        for (let v of ['9999-12-31T23:59:59-05:00', '+012023-11-14T00:00:00Z', '+012023-11-14T00:00:00']) {
            for (let timeZone of ['UTC', 'Asia/Taipei']) {
                let a = await call({ timeZone }, v)
                assert.strictEqual(a.err?.message, msg('timeStart'), `${v} ${timeZone}`)
                let b = await call({ timeZone }, '2023-11-14T00:00:00', v)
                assert.strictEqual(b.err?.message, msg('timeEnd'), `${v} ${timeZone}`)
            }
        }
        assert.strictEqual(reqs.length, 0)
        //對照: 9999年之末為合法之界線, 照送請求(訖點為該時刻之毫秒)
        script = [{ status: 200, body: [row] }]
        let c = await call({ timeZone: 'UTC' }, '2023-11-14T00:00:00', '9999-12-31T23:59:59')
        assert.strictEqual(c.err, null)
        assert.strictEqual(reqs.length, 1)
        assert.strictEqual(new URL(`http://x${reqs[0]}`).searchParams.get('endTime'), '253402300799000')
    })

})
