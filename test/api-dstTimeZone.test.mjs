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

//expectReqs, 期望之各請求起訖: 牆鐘邊界 t_k = dayStart 00:00 + k*hours 小時(字串之線性加法), 段 k 為 [t_k, t_(k+1) 減1秒], 邊界依目標時區換算為毫秒
//此處之邊界皆為 00:00, 不落在切換時段內, 故「邊界減1秒再換算」與「邊界換算後減1000毫秒」相同; 邊界落在切換時段旁者見 DT4、DT5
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
let run = (host, tz, win, iv, id, extra = []) => new Promise((resolve, reject) => {
    let fdData = path.join(fdRoot, `c${id}`)
    let p = spawn(process.execPath, [child, srcDir, tz, win.dayStart, win.now, iv, fdData, ...extra], {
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

    //wallsOf, 自 startIso 起至 nowIso(含)之原生格線各根, 於目標時區之牆鐘字串
    let wallsOf = (startIso, nowIso, stepSec, tz) => {
        let rs = []
        for (let o = Date.parse(startIso); o <= Date.parse(nowIso); o += stepSec * 1000) {
            rs.push(ot(o).tz(tz).format('YYYY-MM-DDTHH:mm:ss'))
        }
        return rs
    }

    //chkWhole, 各請求首尾相接(不缺、不重疊), 各分段檔依檔名串接後恰為自起點至現在之每一根, 且第二次執行只重抓最新分段
    let chkWhole = (r, startIso, nowIso, stepSec, tz, label) => {
        assert.strictEqual(r.err, '', label)
        let q = r.runs[0].reqs.slice().sort((a, b) => a[0] - b[0])
        assert.strictEqual(q[0][0], Date.parse(startIso), `${label}: 起點`)
        for (let k = 0; k < q.length - 1; k++) {
            assert.strictEqual(q[k][1] + 1000, q[k + 1][0], `${label}: 請求${k}與請求${k + 1}不相接`)
        }
        assert.ok(q[q.length - 1][1] >= Date.parse(nowIso), `${label}: 最末請求未含現在`)
        assert.deepStrictEqual(Object.values(r.files).flat(), wallsOf(startIso, nowIso, stepSec, tz), `${label}: 各根`)
        assert.strictEqual(r.runs[1].items.length, 1, `${label}: 第二次執行 ${JSON.stringify(r.runs[1].items)}`)
        assert.ok(r.runs[1].items[0].endsWith(' latest'), label)
        assert.deepStrictEqual(r.runs[1].gaps, [], label)
    }

    it('DT4 秋季重複之時段(分段界線在其旁者): 兩次出現皆取得, 各段首尾相接, 筆數以該段實際長度計而不每次重抓', async function() {
        //W41: 分段為[本段起點, 下一段起點); America/New_York 之 1m 整段為重複之一小時, Europe/Berlin 之 3m 終點落在其內, Australia/Lord_Howe 只重複30分
        this.timeout(60000)
        let cs = [
            ['America/New_York', '2023-11-04', '2023-11-04T04:00:00Z', '2023-11-05T08:30:00Z', '1m', 60],
            ['Europe/Berlin', '2023-10-28', '2023-10-27T22:00:00Z', '2023-10-29T06:30:00Z', '3m', 180],
            ['Australia/Lord_Howe', '2023-04-01', '2023-03-31T13:00:00Z', '2023-04-01T17:45:00Z', '1m', 60],
            ['Europe/Berlin', '2023-10-27', '2023-10-26T22:00:00Z', '2023-11-03T06:30:00Z', '1hr', 3600],
        ]
        let rs = await Promise.all(cs.map(([tz, dayStart, , now, iv], i) => run('UTC', tz, { name: 'fall', dayStart, now }, iv, `dt4-${i}`, ['rows'])))
        for (let i = 0; i < cs.length; i++) {
            let [tz, , start, now, iv, sec] = cs[i]
            chkWhole(rs[i], start, now, sec, tz, `${tz} ${iv}`)
        }
        //重複之一小時整段: 120根, 前後各60根
        assert.strictEqual(rs[0].files['20231105010000.csv'].length, 120)
        assert.strictEqual(rs[0].files['20231105000000.csv'].length, 60)
        assert.strictEqual(rs[0].files['20231105020000.csv'].length, 60)
    })

    it('DT5 春季跳過之時段(分段界線在其旁者): 各段首尾相接而不重疊, 整段落在其內者不請求、無兩段寫到同一檔', async function() {
        //W41: 起點落在跳過之時段者推移後不早於下一段起點, 該段沒有內容
        this.timeout(60000)
        let cs = [
            ['America/New_York', '2023-03-11', '2023-03-11T05:00:00Z', '2023-03-12T09:30:00Z', '1m', 60],
            ['Europe/Berlin', '2023-03-25', '2023-03-24T23:00:00Z', '2023-03-26T05:30:00Z', '3m', 180],
            ['Australia/Lord_Howe', '2023-09-30', '2023-09-29T13:30:00Z', '2023-09-30T18:30:00Z', '1m', 60],
        ]
        let rs = await Promise.all(cs.map(([tz, dayStart, , now, iv], i) => run('UTC', tz, { name: 'spring', dayStart, now }, iv, `dt5-${i}`, ['rows'])))
        for (let i = 0; i < cs.length; i++) {
            let [tz, , start, now, iv, sec] = cs[i]
            chkWhole(rs[i], start, now, sec, tz, `${tz} ${iv}`)
            let tags = rs[i].runs[0].items.map((v) => v.split(' ')[0])
            assert.strictEqual(new Set(tags).size, tags.length, `${tz} ${iv}: 有兩段同檔名`)
        }
        assert.strictEqual(rs[1].files['20230326000000.csv'].length, 40, '跨跳過之一小時者為2小時之根數')
    })

    it('DT6 秋季重複之時段之第二次出現期間執行: 最新分段含現在之根(不停在第一次出現之末)', async function() {
        //W41: 現在為 2023-11-05T06:30Z, 即美東第二次出現之 01:30
        this.timeout(60000)
        let r = await run('UTC', 'America/New_York', { name: 'fall', dayStart: '2023-11-05', now: '2023-11-05T06:30:00Z' }, '1m', 'dt6', ['rows'])
        assert.strictEqual(r.err, '')
        let f = r.files['20231105010000.csv']
        assert.strictEqual(f.length, 91)
        assert.deepStrictEqual([f[0], f[59], f[60], f[90]], ['2023-11-05T01:00:00', '2023-11-05T01:59:00', '2023-11-05T01:00:00', '2023-11-05T01:30:00'])
        assert.strictEqual(r.runs[0].timeLast, '2023-11-05T01:30:00')
    })

    it('DT7 秋季重複之時段內缺根: 第一次出現者記為缺根; 第二次出現者不誤記為第一次, 該段每次執行皆重抓', async function() {
        //W41、W15: 紀錄檔以牆鐘字串記各根, 第二次出現者讀回時為第一次出現, 故不記入
        this.timeout(60000)
        let win = { name: 'fall', dayStart: '2023-11-05', now: '2023-11-05T08:30:00Z' }
        let [a, b] = await Promise.all([
            run('UTC', 'America/New_York', win, '1m', 'dt7a', ['rows', '2023-11-05T05:10:00Z']),
            run('UTC', 'America/New_York', win, '1m', 'dt7b', ['rows', '2023-11-05T06:10:00Z']),
        ])
        for (let i of [0, 1]) {
            assert.deepStrictEqual(a.runs[i].gaps.map((g) => [g.tag, g.from, g.to, g.n]), [['20231105010000', '2023-11-05T01:10:00', '2023-11-05T01:10:00', 1]], `第一次出現, 第${i + 1}次執行`)
            assert.deepStrictEqual(b.runs[i].gaps, [], `第二次出現, 第${i + 1}次執行`)
        }
        assert.deepStrictEqual(a.runs[1].items.map((v) => v.split(' ')[1]), ['latest', 'pending'])
        assert.deepStrictEqual(b.runs[1].items, ['20231105030000 latest', '20231105010000 count'])
        assert.strictEqual(b.files['20231105010000.csv'].length, 119)
    })

})
