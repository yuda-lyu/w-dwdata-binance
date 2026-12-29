import assert from 'assert/strict'
import fs from 'fs'
import http from 'http'
import path from 'path'
import syncData from '../src/syncData.mjs'
import { install, setNow, uninstall } from './tools/fakeClock.mjs'


//規格: sgud/rule/rulebook_kline.md W11(每輪處理舊分段之時間上限為同步間隔之80%, 至少1毫秒; 0於saveData為不限)
//全程只連本機假交易所; 每輪以 'syncData finish' 之訊息同步, 不以延時等待

let fdRoot = path.resolve('./test/_tmp/api-syncDataBudget')


describe('api-syncDataBudget', function() {

    let server = null
    let nReq = 0
    let now = 0 //假時鐘之現在

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        server = http.createServer((req, res) => {
            nReq++
            now++
            setNow(now) //每次請求經過1毫秒
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end('[]')
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    })

    after(async function() {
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

    //oneRound, 執行一輪(run後即stop, 不啟動下一輪)並等其結束, 回傳該輪之請求數
    let oneRound = async (name, timeSyncInterval) => {
        nReq = 0
        now = Date.UTC(2023, 10, 21, 6)
        let dayStart = '2023-11-01' //4hr之分段為8天: 至現在(第20天)共3段
        let log = console.log
        let done = null
        let pDone = new Promise((resolve) => {
            done = resolve
        })
        console.log = (...a) => {
            if (a[0] === 'syncData finish') {
                done()
            }
        }
        install(now)
        try {
            let p = syncData(name, 'price', `http://127.0.0.1:${server.address().port}/api/v3/klines`, 'TESTUSDT', { fdData: fdRoot, dayStart, timeZone: 'UTC', interval: '4hr', timeSyncInterval, useShowLog: true })
            p.run()
            p.stop()
            await pDone
        }
        finally {
            uninstall()
            console.log = log
        }
        return nReq
    }

    it('SB1 timeSyncInterval為1(80%不足1毫秒): 仍有時間上限, 一輪只處理最新段; 其餘為間隔之80%(捨去小數)', async function() {
        //W11: 修前上限為0, 於saveData為不限時間, 間隔最短者反而每輪處理全部舊分段. 假時鐘每次請求經過1毫秒, 故請求數即為可處理之段數
        let cases = [[1, 1], [2, 1], [3, 2], [60000, 3]] //[間隔, 請求數]: 上限依序為1、1、2、48000毫秒, 共3段
        for (let [ti, n] of cases) {
            assert.equal(await oneRound(`SB1-${ti}`, ti), n, `timeSyncInterval=${ti}`)
        }
    })

})
