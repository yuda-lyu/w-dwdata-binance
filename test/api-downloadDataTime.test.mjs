import assert from 'assert/strict'
import http from 'http'
import timers from '../src/timers.mjs'
import downloadData from '../src/downloadData.mjs'
import WDwdataBinance from '../src/WDwdataBinance.mjs'


//規格: sgud/rule/rulebook_time.md W35(時間下限)、W38(timeStart、timeEnd之寫法與換算); README〈Intervals and day boundary〉
//本檔釘住 downloadData 實際送出之起訖毫秒與拒絕之訊息; 全程只連本機假交易所

let reqs = [] //收到之 [startTime, endTime]
let server = null
let ep = () => `http://127.0.0.1:${server.address().port}/api/v3/klines`
let sleepReal = timers.sleep

//MSG, 拒絕之固定訊息(不帶輸入值)
let MSG = (k) => `invalid ${k}: must be a date or time string YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss[.SSS]] (a time may end with Z or an offset such as +08:00) from 1970-01-01T00:00:00Z to 9999-12-31T23:59:59.999Z`

//sent, 呼叫一次並回傳送出之起訖毫秒
let sent = async (timeStart, timeEnd, opt = {}) => {
    reqs = []
    let log = console.log
    console.log = () => {}
    try {
        await downloadData(ep(), 'TESTUSDT', timeStart, timeEnd, '4h', { retryTimes: 0, ...opt })
    }
    finally {
        console.log = log
    }
    assert.equal(reqs.length, 1, `${timeStart} ${timeEnd}`)
    return reqs[0]
}


describe('api-downloadDataTime', function() {

    before(async function() {
        timers.sleep = async () => {}
        server = http.createServer((req, res) => {
            let q = new URL(req.url, 'http://127.0.0.1').searchParams
            reqs.push([Number(q.get('startTime')), Number(q.get('endTime'))])
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end('[]')
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    })

    after(async function() {
        timers.sleep = sleepReal
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
    })

    it('DT-A 帶Z或±hh:mm之起訖依其時差送出, 與opt.timeZone(含預設Asia/Taipei)無關', async function() {
        //W38: 修前先拆成UTC牆鐘再套一次timeZone, 整段偏移一個時區差
        let exp = [Date.UTC(2023, 11, 31, 16), Date.UTC(2024, 0, 1, 16)]
        for (let opt of [{}, { timeZone: 'Asia/Taipei' }, { timeZone: 'UTC' }, { timeZone: 'America/New_York' }]) {
            let id = JSON.stringify(opt)
            assert.deepEqual(await sent('2024-01-01T00:00:00+08:00', '2024-01-02T00:00:00+08:00', opt), exp, id)
            assert.deepEqual(await sent('2023-12-31T16:00:00Z', '2024-01-01T16:00:00Z', opt), exp, id)
            assert.deepEqual(await sent('2023-12-31T11:00-05:00', '2024-01-01 16:00:00.000Z', opt), exp, id)
        }
    })

    it('DT-B 不帶時差之起訖依opt.timeZone送出; 日期、時分、空白相接照收', async function() {
        let exp = [Date.UTC(2023, 11, 31, 16), Date.UTC(2024, 0, 1, 0, 30)]
        for (let opt of [{}, { timeZone: 'Asia/Taipei' }]) {
            assert.deepEqual(await sent('2024-01-01', '2024-01-01T08:30', opt), exp)
            assert.deepEqual(await sent('2024-01-01 00:00', '2024-01-01 08:30:00', opt), exp)
        }
        assert.deepEqual(await sent('2024-01-01', '2024-01-01T08:30', { timeZone: 'UTC' }), [Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 1, 8, 30)])
    })

    it('DT-C America/New_York: 春季跳過之02:30往後推移1小時, 秋季重複之01:30取較早者; 帶時差者可指定第二次出現', async function() {
        let opt = { timeZone: 'America/New_York' }
        assert.deepEqual(await sent('2024-03-10T02:30:00', '2024-03-10T04:00:00', opt), [Date.UTC(2024, 2, 10, 7, 30), Date.UTC(2024, 2, 10, 8)])
        assert.deepEqual(await sent('2024-11-03T01:30:00', '2024-11-03T03:00:00', opt), [Date.UTC(2024, 10, 3, 5, 30), Date.UTC(2024, 10, 3, 8)])
        assert.deepEqual(await sent('2024-11-03T01:30:00-05:00', '2024-11-03T03:00:00', opt), [Date.UTC(2024, 10, 3, 6, 30), Date.UTC(2024, 10, 3, 8)])
    })

    it('DT-D 不存在之日期或時刻(不論有無時差)、24:00、其他寫法與非字串皆拒(固定訊息, 不帶輸入值), 不送請求', async function() {
        reqs = []
        let ok = '2024-03-05T00:00:00'
        let bads = [
            '2024-02-30', '2024-02-30T00:00:00', '2024-02-30T00:00:00Z', '2023-02-29T00:00:00+08:00', '2024-13-01T00:00:00Z', '2024-01-01T24:00', '2024-01-01T24:00:00Z', '2024-01-01T10:60:00Z',
            'Nov 14 2023', '11/14/2023', '2023/11/14', '20231114', 'Tue, 14 Nov 2023 00:00:00 -0500', '2023-11-14Z', '2023-11-14T00:00:00+0800', ' 2023-11-14', '',
            undefined, null, 1700000000000, new Date(1700000000000),
        ]
        for (let v of bads) {
            for (let opt of [{ retryTimes: 0 }, { retryTimes: 0, timeZone: 'UTC' }]) {
                await assert.rejects(downloadData(ep(), 'TESTUSDT', v, ok, '4h', opt), (err) => err.message === MSG('timeStart'), `timeStart ${String(v)}`)
                await assert.rejects(downloadData(ep(), 'TESTUSDT', '2024-01-01', v, '4h', opt), (err) => err.message === MSG('timeEnd'), `timeEnd ${String(v)}`)
            }
        }
        assert.equal(reqs.length, 0)
    })

    it('DT-F 上限以換算後之時刻計, 帶不帶時差相同: UTC以西之時區之9999-12-31T23:59:59不送請求; 恰為上限者照送', async function() {
        //W38: 用到換算之入口為downloadData之timeStart與timeEnd(直接匯入與WDwdataBinance()之掛出者)
        let last = 253402300799999 //9999-12-31T23:59:59.999Z
        let fns = [downloadData, WDwdataBinance().downloadData]
        for (let timeZone of ['Etc/GMT+5', 'America/New_York']) {
            assert.deepEqual(await sent('9999-12-31', '9999-12-31T18:59:59.999', { timeZone }), [Date.UTC(9999, 11, 31, 5), last], timeZone)
            reqs = []
            for (let v of ['9999-12-31T19:00', '9999-12-31T23:59:59', '9999-12-31 19:00:00.000']) {
                for (let fn of fns) {
                    let opt = { retryTimes: 0, timeZone }
                    await assert.rejects(fn(ep(), 'TESTUSDT', v, '2024-01-01', '4h', opt), (err) => err.message === MSG('timeStart'), `timeStart ${v} ${timeZone}`)
                    await assert.rejects(fn(ep(), 'TESTUSDT', '2024-01-01', v, '4h', opt), (err) => err.message === MSG('timeEnd'), `timeEnd ${v} ${timeZone}`)
                }
            }
            assert.equal(reqs.length, 0, timeZone)
        }
    })

    it('DT-E 時間之上下限: 預設時區下1970-01-01T00:00:00Z不早於下限; 帶時差者以換算後之時刻計', async function() {
        //W35: 檢查之值即送出之值
        assert.deepEqual(await sent('1970-01-01T00:00:00Z', '1970-01-02T00:00:00Z'), [0, 86400000])
        assert.deepEqual(await sent('1970-01-01T08:00:00+08:00', '9999-12-31T23:59:59.999Z'), [0, 253402300799999])
        reqs = []
        for (let v of ['1969-12-31T23:59:59Z', '1970-01-01T00:00:00+08:00', '1970-01-01T00:00:00', '9999-12-31T23:59:59-05:00']) {
            await assert.rejects(downloadData(ep(), 'TESTUSDT', v, '2024-01-01', '4h', { retryTimes: 0 }), (err) => err.message === MSG('timeStart'), v)
            await assert.rejects(downloadData(ep(), 'TESTUSDT', '2024-01-01', v, '4h', { retryTimes: 0 }), (err) => err.message === MSG('timeEnd'), v)
        }
        assert.equal(reqs.length, 0)
    })

})
