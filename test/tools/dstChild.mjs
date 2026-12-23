//api-dstTimeZone 之子行程: 以指定之主機時區(由父行程以 env.TZ 傳入)對本機假交易所跑一次 saveData(直接下載), 輸出各請求之 startTime、endTime
//用法: node dstChild.mjs <srcDir> <timeZone> <dayStart> <nowIso> <interval> <fdData> [mode] [dropIso]
//mode 為 'rows' 時, 假交易所依請求之起訖回原生格線之各根(不含晚於現在者), 並以同一資料夾連跑兩次, RESULT 另含 runs(各次之 reqs、items、gaps)、files(各分段檔之各列開盤牆鐘字串) 與 timeLast; dropIso(逗號分隔)為假交易所缺之根
//srcDir 為 saveData.mjs 所在之 src 資料夾(測試用 ./src; 對照修前版時指向修前版之複本)
//全程只連本機假交易所(listen(0)); 假時鐘使「現在」固定; timers.sleep 注入為不等待
import fs from 'fs'
import http from 'http'
import path from 'path'
import { pathToFileURL } from 'url'

let [srcDir, timeZone, dayStart, nowIso, interval, fdData, mode = '', dropIso = ''] = process.argv.slice(2)
let useRows = mode === 'rows'
let drops = new Set(dropIso.split(',').filter(Boolean).map((v) => Date.parse(v)))
let stepOf = { '1m': 60e3, '3m': 180e3, '30m': 1800e3, '1h': 3600e3, '4h': 14400e3 }
let RealDate = globalThis.Date

//hostOffset, 子行程之主機時區於 nowIso 之偏移(分鐘, getTimezoneOffset), 供父行程斷言 env.TZ 確已生效
let hostOffset = new RealDate(nowIso).getTimezoneOffset()

//假時鐘
let clock = Date.parse(nowIso)
class FakeDate extends RealDate {
    constructor(...args) {
        if (args.length === 0) {
            super(clock)
        }
        else {
            super(...args)
        }
    }

    static now() {
        return clock
    }
}
globalThis.Date = FakeDate

let imp = (f) => import(pathToFileURL(path.resolve(srcDir, f)).href)
let { default: saveData } = await imp('saveData.mjs')
let { default: timers } = await imp('timers.mjs')
timers.sleep = async () => {}

let reqs = []
let server = http.createServer((req, res) => {
    let u = new URL(req.url, 'http://127.0.0.1')
    let [t0, t1] = [Number(u.searchParams.get('startTime')), Number(u.searchParams.get('endTime'))]
    reqs.push([t0, t1])
    let rows = []
    if (useRows) {
        let step = stepOf[u.searchParams.get('interval')]
        for (let o = Math.ceil(t0 / step) * step; o <= Math.min(t1, clock); o += step) {
            if (!drops.has(o)) {
                rows.push([o, '1', '2', '0.5', '1.5', '10', o + step - 1, '15', 3, '5', '7', '0'])
            }
        }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(rows))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let port = server.address().port

let log = console.log
console.log = () => {}
let err = ''
let runs = []
let files = {}
let run = () => saveData('DST', 'price', `http://127.0.0.1:${port}/api/v3/klines`, 'TESTUSDT', interval, { dayStart, timeZone, fdData, aggregateFrom: 'none' })
try {
    if (useRows) {
        for (let i = 0; i < 2; i++) {
            let n = reqs.length
            let r = await run()
            runs.push({ reqs: reqs.slice(n), items: r.items.map((v) => `${v.tag} ${v.reason}`), gaps: r.gaps || [], timeLast: r.timeLast })
        }
        let fd = path.join(fdData, 'DST', 'price', interval)
        for (let f of fs.readdirSync(fd).filter((v) => v.endsWith('.csv')).sort()) {
            files[f] = fs.readFileSync(path.join(fd, f), 'utf8').split('\n').map((v) => v.slice(0, 19))
        }
    }
    else {
        await run()
    }
}
catch (e) {
    err = e.message
}
console.log = log
server.closeAllConnections()
await new Promise((resolve) => server.close(resolve))
fs.rmSync(fdData, { recursive: true, force: true })
process.stdout.write(`RESULT ${JSON.stringify({ hostOffset, err, reqs, runs, files })}\n`)
process.exit(0)
