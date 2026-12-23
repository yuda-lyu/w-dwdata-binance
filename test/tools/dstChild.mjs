//api-dstTimeZone 之子行程: 以指定之主機時區(由父行程以 env.TZ 傳入)對本機假交易所跑一次 saveData(直接下載), 輸出各請求之 startTime、endTime
//用法: node dstChild.mjs <srcDir> <timeZone> <dayStart> <nowIso> <interval> <fdData>
//srcDir 為 saveData.mjs 所在之 src 資料夾(測試用 ./src; 對照修前版時指向修前版之複本)
//全程只連本機假交易所(listen(0)); 假時鐘使「現在」固定; timers.sleep 注入為不等待
import fs from 'fs'
import http from 'http'
import path from 'path'
import { pathToFileURL } from 'url'

let [srcDir, timeZone, dayStart, nowIso, interval, fdData] = process.argv.slice(2)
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
    reqs.push([Number(u.searchParams.get('startTime')), Number(u.searchParams.get('endTime'))])
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('[]')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let port = server.address().port

let log = console.log
console.log = () => {}
let err = ''
try {
    await saveData('DST', 'price', `http://127.0.0.1:${port}/api/v3/klines`, 'TESTUSDT', interval, { dayStart, timeZone, fdData, aggregateFrom: 'none' })
}
catch (e) {
    err = e.message
}
console.log = log
server.closeAllConnections()
await new Promise((resolve) => server.close(resolve))
fs.rmSync(fdData, { recursive: true, force: true })
process.stdout.write(`RESULT ${JSON.stringify({ hostOffset, err, reqs })}\n`)
process.exit(0)
