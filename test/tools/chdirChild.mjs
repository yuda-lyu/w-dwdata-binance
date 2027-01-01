import http from 'http'
import path from 'path'
import saveData from '../../src/saveData.mjs'
import saveFunding from '../../src/saveFunding.mjs'
import saveMetrics from '../../src/saveMetrics.mjs'
import syncData from '../../src/syncData.mjs'
import syncFunding from '../../src/syncFunding.mjs'
import syncMetrics from '../../src/syncMetrics.mjs'
import { makeZip } from './zipFixture.mjs'


//api-pathAtCall之子行程夾具: 於甲夾呼叫後切換工作目錄到乙夾, 端點為本行程於127.0.0.1之替身, 結果印於stdout末行. 工作目錄為整個行程共用, 於測試行程內切換會影響其他案
//用法: node chdirChild.mjs <函數名> <甲夾> <乙夾, 空字串者不切換> <rel | abs> <dayStart>
//切換時機: sync* 於建立之後、run之前; save* 於第一個請求到達替身時(其後才寫檔)
let [name, A, B, form, dayStart] = process.argv.slice(2)


let move = () => {
    if (B) {
        process.chdir(B)
    }
}


//zipOf, 某日之metrics日檔, 只有首列
let HEAD = 'create_time,symbol,sum_open_interest,sum_open_interest_value,count_toptrader_long_short_ratio,sum_toptrader_long_short_ratio,count_long_short_ratio,sum_taker_long_short_vol_ratio'
let zipOf = (day) => makeZip([{ name: `TESTUSDT-metrics-${day}.csv`, data: `${HEAD}\n${day} 00:00:00,TESTUSDT,1.5,2.5,3.5,4.5,5.5,6.5\n` }])


//替身: K線為固定內容, 資金費率每次請求一筆, metrics每日一列
let HR = 3600000
let STEPS = { '1m': HR / 60, '30m': HR / 2, '1h': HR, '4h': 4 * HR, '1d': 24 * HR }
let onReq = () => {}
let server = http.createServer((req, res) => {
    onReq()
    let u = new URL(req.url, 'http://127.0.0.1')
    let day = /TESTUSDT-metrics-(\d{4}-\d{2}-\d{2})/.exec(u.pathname)?.[1]
    if (day) {
        res.end(zipOf(day))
        return
    }
    res.setHeader('content-type', 'application/json')
    let t0 = Number(u.searchParams.get('startTime'))
    let t1 = Number(u.searchParams.get('endTime'))
    if (u.pathname === '/funding') {
        let t = Math.ceil(t0 / (8 * HR)) * 8 * HR
        res.end(JSON.stringify(t <= t1 ? [{ symbol: 'TESTUSDT', fundingTime: t, fundingRate: '0.0001', markPrice: '100' }] : []))
        return
    }
    let step = STEPS[u.searchParams.get('interval')]
    let rows = []
    for (let t = t0; t <= t1 && rows.length < 1000 && t + step <= Date.now(); t += step) {
        rows.push([t, '1', '2', '0.5', '1.5', '10', t + step - 1, '10', 5, '5', '5', '0'])
    }
    res.end(JSON.stringify(rows))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let base = `http://127.0.0.1:${server.address().port}`


let fdData = form === 'abs' ? path.join(A, 'data') : './data'
let opt = { fdData, dayStart, timeZone: 'UTC', retryTimes: 0, timeRequestGap: 0 }


//sync, 建立後切換, run完成一輪即停止
let sync = async (f, ep, extra = {}) => {
    let log0 = console.log
    let logs = []
    let s = f('T', 'price', `${base}${ep}`, 'TESTUSDT', { ...opt, useShowLog: true, timeSyncInterval: 600000, ...extra })
    move()
    await new Promise((resolve) => {
        console.log = (...a) => {
            logs.push(a.map(String).join(' '))
            if (/finish$/.test(String(a[0]))) {
                resolve()
            }
        }
        s.run()
    })
    s.stop()
    console.log = log0
    return logs.filter((v) => v.includes('can not'))
}


//save, 請求到達時切換
let save = async (f, ...a) => {
    onReq = move
    let r = await f(...a)
    return r.aggregate ? { segments: r.aggregate.segments.length, missing: r.aggregate.missing.length } : {}
}


let calls = {
    syncData: () => sync(syncData, '/klines', { interval: '1hr' }),
    syncFunding: () => sync(syncFunding, '/funding'),
    syncMetrics: () => sync(syncMetrics, '/metrics'),
    saveData: () => save(saveData, 'T', 'price', `${base}/klines`, 'TESTUSDT', '4hr', { ...opt, timeZone: 'Asia/Kolkata' }),
    saveFunding: () => save(saveFunding, 'T', 'price', `${base}/funding`, 'TESTUSDT', opt),
    saveMetrics: () => save(saveMetrics, 'T', 'price', `${base}/metrics`, 'TESTUSDT', opt),
}


process.chdir(A)
let r = await calls[name]()
console.log(JSON.stringify({ r, moved: process.cwd() !== A }))
server.close()
server.closeAllConnections()
process.exit(0)
