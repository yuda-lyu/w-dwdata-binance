import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'


ot.extend(utc)
ot.extend(timezone)


//規格: sgud/rule/rulebook.md W34(時、秒之加減用wsemi之addHour、addSecond, 與主機之本地時區脫鉤)、W4(直接下載之日界與分段)
//做法: 每案以子行程執行(env.TZ 指定主機時區, 於子行程斷言偏移確已生效), 對本機假交易所跑 saveData, 比對各請求之起訖毫秒與以純字串算術得出之期望值;
//      期望值只依「目標時區之牆鐘字串線性加減」, 與主機時區無關, 故各主機時區須得同一組請求(修前以 dayjs 之 add 於日光節約之主機時區, 切換日之分段終點偏1小時)
//全程只連本機假交易所; 子行程之暫存於 test/_tmp/api-dstTimeZone/

let fdRoot = path.resolve('./test/_tmp/api-dstTimeZone')
let child = path.resolve('./test/tools/dstChild.mjs')
let srcDir = path.resolve(process.env.DST_SRC_DIR || './src') //對照修前版時由環境變數指向修前版之複本

//主機時區(含日光節約者與非整點偏移者)與其於各視窗之 getTimezoneOffset(分鐘; 西為正)
let HOSTS = [
    { tz: 'UTC', off: { spring: 0, fall: 0 } },
    { tz: 'Asia/Taipei', off: { spring: -480, fall: -480 } },
    { tz: 'America/New_York', off: { spring: 240, fall: 300 } },
    { tz: 'Australia/Lord_Howe', off: { spring: -660, fall: -660 } },
]
let TARGETS = ['America/New_York', 'Asia/Taipei']
let WINS = [
    { name: 'spring', dayStart: '2023-03-11', now: '2023-03-14T12:00:00Z' },
    { name: 'fall', dayStart: '2023-11-03', now: '2023-11-07T12:00:00Z' },
]
let IVS = [
    { iv: '1hr', hours: 48 },
    { iv: '4hr', hours: 192 },
]


//addHours, 牆鐘字串加n小時(以UTC之曆法算術, 與任何時區無關)
let addHours = (s, n) => {
    let m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(s)
    let t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) + n * 3600 * 1000
    return new Date(t).toISOString().slice(0, 19)
}

//expectReqs, 期望之各請求起訖: 牆鐘邊界 t_k = dayStart 00:00 + k*hours 小時(字串之線性加法), 段 k 為 [t_k, t_(k+1) 減1秒], 各牆鐘字串依目標時區換算為毫秒
//段終點為「下一個邊界之牆鐘字串減1秒」再換算(與「下一個邊界換算後減1000毫秒」於日光節約切換點之前後不同)
let expectReqs = (win, tz, hours) => {
    let wallNow = ot(Date.parse(win.now)).tz(tz).format('YYYY-MM-DDTHH:mm:ss')
    let start = `${win.dayStart}T00:00:00`
    let ts = []
    let n = -hours
    while (true) {
        n += hours
        let t = addHours(start, n)
        ts.push(t)
        if (t > wallNow) {
            break
        }
    }
    let out = []
    for (let k = 0; k < ts.length - 1; k++) {
        let te = new Date(Date.parse(`${ts[k + 1]}Z`) - 1000).toISOString().slice(0, 19) //牆鐘字串減1秒(UTC曆法算術)
        out.push([ot.tz(ts[k], tz).valueOf(), ot.tz(te, tz).valueOf()])
    }
    return out
}

//run, 起一個子行程並取得其 RESULT; 逾時 60 秒即終止(單案不得懸置)
let run = (host, tz, win, iv, id) => new Promise((resolve, reject) => {
    let fdData = path.join(fdRoot, `c${id}`)
    let p = spawn(process.execPath, [child, srcDir, tz, win.dayStart, win.now, iv, fdData], {
        env: { ...process.env, TZ: host },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    p.stdout.on('data', (b) => {
        out += b
    })
    p.stderr.on('data', (b) => {
        err += b
    })
    let tm = setTimeout(() => {
        p.kill()
    }, 60000)
    p.on('close', () => {
        clearTimeout(tm)
        let m = /^RESULT (.*)$/m.exec(out)
        if (!m) {
            reject(new Error(`子行程無結果: ${err.slice(0, 300)}`))
            return
        }
        resolve(JSON.parse(m[1]))
    })
})


describe('api-dstTimeZone', function() {

    before(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
    })

    after(function() {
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

    it('DT1 期望值本身: 目標時區 America/New_York 之切換日(2023-03-12), 1hr 之段起訖含該日仍為牆鐘字串之線性加減(自證, 不依賴被測碼)', function() {
        //W34: 段終點 = 下一個邊界之牆鐘字串減1秒, 再依目標時區換算
        let win = WINS[0]
        let r = expectReqs(win, 'America/New_York', 48)
        assert.ok(r.length >= 2)
        //第一段: 2023-03-11T00:00:00(EST, UTC-5) 至 2023-03-12T23:59:59(EDT, UTC-4)
        assert.strictEqual(r[0][0], Date.parse('2023-03-11T05:00:00Z'))
        assert.strictEqual(r[0][1], Date.parse('2023-03-13T03:59:59Z'))
        //第二段起點 2023-03-13T00:00:00(EDT)
        assert.strictEqual(r[1][0], Date.parse('2023-03-13T04:00:00Z'))
        //相鄰兩段首尾相接(終點加1秒即下一段起點)
        for (let k = 0; k < r.length - 1; k++) {
            assert.strictEqual(r[k][1] + 1000, r[k + 1][0], `段${k}與段${k + 1}不相接`)
        }
    })

    it('DT2 日光節約之主機時區(America/New_York、Australia/Lord_Howe)與非日光節約者(UTC、Asia/Taipei)對同一目標時區得同一組請求起訖, 且等於牆鐘字串之線性加減', async function() {
        //W34(P3): 修前以 dayjs 之 add 於主機本地時區, 日光節約之主機於切換日之分段終點偏1小時, 且結果隨主機時區而異
        this.timeout(170000)
        let cases = []
        let id = 0
        for (let h of HOSTS) {
            for (let tz of TARGETS) {
                for (let win of WINS) {
                    for (let v of IVS) {
                        id++
                        cases.push({ h, tz, win, v, id })
                    }
                }
            }
        }
        let results = new Array(cases.length)
        let next = 0
        let worker = async () => {
            while (next < cases.length) {
                let i = next++
                let c = cases[i]
                results[i] = await run(c.h.tz, c.tz, c.win, c.v.iv, c.id)
            }
        }
        await Promise.all([worker(), worker(), worker(), worker()])
        let bad = []
        for (let i = 0; i < cases.length; i++) {
            let c = cases[i]
            let r = results[i]
            let label = `host=${c.h.tz} target=${c.tz} win=${c.win.name} iv=${c.v.iv}`
            //主機時區確已生效(子行程之 getTimezoneOffset)
            assert.strictEqual(r.hostOffset, c.h.off[c.win.name], `${label}: 子行程之主機時區未生效(env.TZ 未傳到)`)
            assert.strictEqual(r.err, '', `${label}: saveData 不應失敗`)
            let exp = expectReqs(c.win, c.tz, c.v.hours)
            let got = r.reqs.slice().sort((a, b) => a[0] - b[0])
            if (JSON.stringify(got) !== JSON.stringify(exp)) {
                bad.push(label)
            }
        }
        assert.deepStrictEqual(bad, [], `與期望(牆鐘字串線性加減)不同之案: ${bad.join('; ')}`)
    })

    it('DT3 非日光節約之主機時區(UTC)之輸出, 對日光節約之目標時區亦為牆鐘字串之線性加減(釘住修前即正確之行為)', async function() {
        this.timeout(60000)
        let win = WINS[1]
        let r = await run('UTC', 'America/New_York', win, '4hr', 'pin')
        assert.strictEqual(r.hostOffset, 0)
        let exp = expectReqs(win, 'America/New_York', 192)
        assert.deepStrictEqual(r.reqs.slice().sort((a, b) => a[0] - b[0]), exp)
    })

})
