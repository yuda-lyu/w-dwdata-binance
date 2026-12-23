import assert from 'assert'
import fs from 'fs'
import path from 'path'
import http from 'http'
import saveData from '../src/saveData.mjs'
import syncData from '../src/syncData.mjs'
import checkDataComplete from '../src/checkDataComplete.mjs'
import timers from '../src/timers.mjs'
import { getIntervals, getIntervalPlan } from '../src/intervals.mjs'


//規格: sgud/rule/rulebook.md W36(資料夾之判定與建立: 先於任何連網)、W40(選項之判讀: 給了而無效即拋'invalid opt.<名稱>: must be <種類描述>', 不帶輸入值, 先於任何連網、建夾、寫檔)
//全程只連本機假交易所(listen(0)); 暫存於 test/_tmp/api-saveDataGuards/

let fdRoot = path.resolve('./test/_tmp/api-saveDataGuards')
let DEAD = 'http://127.0.0.1:9/api/v3/klines' //無人監聽之埠: 乾跑與驗證失敗之案不應連網
let DAY = 'a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z'
let D = 24 * 3600 * 1000
let todayMs = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
let dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)
let sleepReal = timers.sleep
let server = null
let reqs = []
let dropOpen = null //假交易所略過之一根之開盤時刻(毫秒)
let ep = () => `http://127.0.0.1:${server.address().port}/api/v3/klines`

let quiet = async (f) => {
    let log = console.log
    console.log = () => {}
    try {
        return await f()
    }
    finally {
        console.log = log
    }
}

//thrower, 於base之外另加讀取即拋錯之鍵(使其判為不可讀, 嚴格鍵即拋含種類描述之固定訊息)
let thrower = (base, key) => {
    let o = { ...base }
    let get = () => {
        throw new Error('boom')
    }
    Object.defineProperty(o, key, { enumerable: true, configurable: true, get })
    return o
}


describe('api-saveDataGuards', function() {

    before(async function() {
        timers.sleep = async () => {}
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
        server = http.createServer((req, res) => {
            let u = new URL(req.url, 'http://127.0.0.1')
            let s = Number(u.searchParams.get('startTime'))
            let e = Number(u.searchParams.get('endTime'))
            let iv = u.searchParams.get('interval') === '8h' ? 8 * 3600 * 1000 : 4 * 3600 * 1000
            reqs.push({ startTime: s, endTime: e, interval: u.searchParams.get('interval') })
            let rows = []
            for (let o = Math.ceil(s / iv) * iv; o <= e && o <= Date.now() && rows.length < 1000; o += iv) {
                if (o !== dropOpen) {
                    rows.push([o, '1.5', '2.5', '0.5', '1.25', '3', o + iv - 1, '4', 5, '6', '7', '0'])
                }
            }
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify(rows))
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    })

    beforeEach(function() {
        reqs = []
        dropOpen = null
    })

    after(async function() {
        timers.sleep = sleepReal
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
        fs.rmSync(fdRoot, { recursive: true, force: true })
        try {
            let fdTmp = path.dirname(fdRoot)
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

    //G1: 嚴格鍵之固定訊息逐字('invalid opt.<名稱>: must be <種類描述>', 不帶輸入值); 以讀取即拋錯之鍵觸發, 與值之判定函數無關
    let FD = path.join(fdRoot, 'g1')
    let ENTRY = {
        saveData: {
            base: { fdData: FD, dayStart: '2026-12-01', timeZone: 'UTC', useDryRun: true },
            call: (o) => saveData('T', 'price', DEAD, 'TESTUSDT', '4hr', o),
            keys: [['fdData', 'a non-empty string'], ['dayStart', DAY], ['timeZone', 'a non-empty string'], ['aggregateFrom', 'one of auto, none or an interval key'], ['noDataTimes', 'a positive integer'], ['timeNoData', 'a non-negative integer'], ['useDryRun', 'a boolean']],
        },
        syncData: {
            base: { fdData: FD, dayStart: '2026-12-01', timeZone: 'UTC', interval: '4hr' },
            call: (o) => syncData('T', 'price', DEAD, 'TESTUSDT', o),
            keys: [['fdData', 'a non-empty string'], ['dayStart', DAY], ['timeZone', 'a non-empty string'], ['aggregateFrom', 'one of auto, none or an interval key'], ['interval', 'a non-empty string'], ['noDataTimes', 'a positive integer'], ['timeNoData', 'a non-negative integer']],
        },
        getIntervalPlan: {
            base: { dayStart: '2026-12-01', timeZone: 'UTC' },
            call: (o) => getIntervalPlan('4hr', o),
            keys: [['aggregateFrom', `one of auto, none, ${Object.keys(getIntervals()).join(', ')}`], ['dayStart', DAY], ['timeZone', 'a non-empty string']],
        },
        checkDataComplete: {
            base: { dataNum: 1, dataSec: 14400, timeZone: 'UTC', mtimeMs: 1 },
            call: (o) => checkDataComplete('', o),
            keys: [['dataNum', 'a positive integer'], ['dataSec', 'a positive integer'], ['timeZone', 'a non-empty string']],
        },
    }
    for (let [name, en] of Object.entries(ENTRY)) {
        for (let [key, desc] of en.keys) {
            it(`G1 ${name}.${key}: 不可讀時拋 'invalid opt.${key}: must be ${desc}'`, async function() {
                await assert.rejects((async () => en.call(thrower(en.base, key)))(), (err) => err.message === `invalid opt.${key}: must be ${desc}`)
            })
        }
    }

    it('G2 saveData: dayStart換算後早於1970(依timeZone)與aggregateFrom皆無效時, 先拒dayStart(其後之判定不先行)', async function() {
        let o = { fdData: path.join(fdRoot, 'g2'), dayStart: '1970-01-01', timeZone: 'Asia/Taipei', aggregateFrom: '7hr', useDryRun: true }
        await assert.rejects(saveData('T', 'price', DEAD, 'TESTUSDT', '4hr', o), (err) => err.message === `invalid opt.dayStart: must be ${DAY}`)
        assert.strictEqual(fs.existsSync(o.fdData), false)
    })

    it('G3 saveData、syncData: 須合併之週期搭配有日光節約之時區即拒(timeZone須傳入週期計畫之判定), 先於連網與建夾', async function() {
        let fd = path.join(fdRoot, 'g3')
        let msg = (err) => err.message.startsWith('invalid opt.timeZone: must be a fixed-offset time zone without daylight saving time')
        await assert.rejects(saveData('T', 'price', DEAD, 'TESTUSDT', '1day', { fdData: fd, dayStart: '2023-01-01', timeZone: 'America/New_York', useDryRun: true }), msg)
        assert.throws(() => syncData('T', 'price', DEAD, 'TESTUSDT', { fdData: fd, dayStart: '2023-01-01', timeZone: 'America/New_York', interval: '1day' }), msg)
        assert.strictEqual(fs.existsSync(fd), false)
    })

    it('G4 saveData: 合併週期之乾跑不建合併資料夾(基底資料夾沿用既有行為: 乾跑亦建立)', async function() {
        let fd = path.join(fdRoot, 'g4')
        let dayStart = dayOf(todayMs - 6 * D)
        let plan = getIntervalPlan('1day', { timeZone: 'Asia/Taipei', dayStart })
        let r = await saveData('T', 'price', DEAD, 'TESTUSDT', '1day', { fdData: fd, dayStart, timeZone: 'Asia/Taipei', useDryRun: true })
        assert.ok(r.items.length > 0, '前提: 乾跑列出待抓分段')
        assert.strictEqual(fs.existsSync(path.join(fd, 'T', 'price', plan.key)), false, '合併資料夾不建')
        assert.strictEqual(fs.existsSync(path.join(fd, 'T', 'price', plan.baseKey)), true, '基底資料夾(既有行為)')
    })

    it('G5 saveData: 合併資料夾被檔案占用(建不起來)時以固定訊息 reject, 先於基底之任何連網', async function() {
        let fd = path.join(fdRoot, 'g5')
        let dayStart = dayOf(todayMs - 6 * D)
        let plan = getIntervalPlan('1day', { timeZone: 'Asia/Taipei', dayStart })
        let fpAgg = path.join(fd, 'T', 'price', plan.key)
        fs.mkdirSync(path.dirname(fpAgg), { recursive: true })
        fs.writeFileSync(fpAgg, 'OCCUPIED', 'utf8')
        await quiet(async () => {
            await assert.rejects(saveData('T', 'price', ep(), 'TESTUSDT', '1day', { fdData: fd, dayStart, timeZone: 'Asia/Taipei' }), (err) => err.message === 'failed to create the data folder')
        })
        assert.strictEqual(reqs.length, 0, '先於任何連網')
        assert.strictEqual(fs.readFileSync(fpAgg, 'utf8'), 'OCCUPIED', '占用之檔案不被動')
    })

    it('G6 saveData: 合併時以基底下載已讀入之缺根紀錄判定缺根成因, 不另重讀基底資料夾之紀錄檔', async function() {
        let fd = path.join(fdRoot, 'g6')
        let dayStart = dayOf(todayMs - 6 * D)
        let plan = getIntervalPlan('1day', { timeZone: 'Asia/Taipei', dayStart })
        dropOpen = Math.floor((todayMs - 3 * D) / (8 * 3600 * 1000)) * 8 * 3600 * 1000 //略過一根8hr
        let reads = []
        let rf = fs.readFileSync
        fs.readFileSync = (p, ...a) => {
            if (String(p).endsWith('_gaps.json')) {
                reads.push(String(p))
            }
            return rf(p, ...a)
        }
        try {
            await quiet(() => saveData('T', 'price', ep(), 'TESTUSDT', '1day', { fdData: fd, dayStart, timeZone: 'Asia/Taipei' }))
        }
        finally {
            fs.readFileSync = rf
        }
        assert.ok(reqs.some((q) => q.interval === '8h'), '前提: 以8hr為基底下載')
        assert.deepStrictEqual(reads.filter((p) => p.includes(plan.baseKey)), [], '基底資料夾之紀錄檔於本次呼叫內不重讀(首次呼叫時尚無紀錄檔, saveNative讀取時為不存在)')
    })

})
