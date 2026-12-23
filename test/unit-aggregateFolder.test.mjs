import assert from 'assert'
import fs from 'fs'
import path from 'path'
import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import aggregateData from '../src/aggregateData.mjs'
import { getIntervalPlan } from '../src/intervals.mjs'


ot.extend(utc)
ot.extend(timezone)


//規格: sgud/rule/rulebook.md W36(資料夾為目錄連結者照常使用、建不起來以固定訊息拒絕、先於讀寫)
//aggregateData 之合併資料夾(fdAgg): 不存在者建立; 為目錄連結者沿用; 被檔案占用者以固定訊息 'failed to create the data folder' 拋出(不帶路徑), 先於讀基底與寫檔

let fdRoot = './test/_tmp/unit-aggregateFolder'
let tz = 'Asia/Taipei'
let dayStart = '2026-12-01'

//ctx, 取得乾淨之基底資料夾(空)與合併資料夾之路徑
let ctx = (name) => {
    let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart })
    let fd = path.resolve(fdRoot, name)
    fs.rmSync(fd, { recursive: true, force: true })
    fs.mkdirSync(path.join(fd, 'base'), { recursive: true })
    return { plan, fd, fdBase: path.join(fd, 'base'), fdAgg: path.join(fd, 'agg') }
}
let run = (c) => aggregateData({ fdBase: c.fdBase, fdAgg: c.fdAgg, plan: c.plan, timeZone: tz, dayStart, timeGrace: 60000 })


describe('unit-aggregateFolder', function() {

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        try {
            let fdTmp = path.dirname(path.resolve(fdRoot))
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

    it('AF1 合併資料夾不存在: 建立(基底無資料而無輸出時亦建立)', function() {
        //W36: 資料夾不存在者建立
        let c = ctx('af1')
        assert.strictEqual(fs.existsSync(c.fdAgg), false)
        run(c)
        assert.strictEqual(fs.statSync(c.fdAgg).isDirectory(), true)
    })

    it('AF2 合併資料夾被檔案占用: 以固定訊息拒絕(不帶路徑), 不讀基底、不寫任何檔', function() {
        //W36: 建不起來即以固定訊息拋出, 先於任何讀寫
        let c = ctx('af2')
        fs.writeFileSync(c.fdAgg, 'x', 'utf8')
        assert.throws(() => run(c), (e) => {
            assert.strictEqual(e.message, 'failed to create the data folder')
            assert.strictEqual(e.message.includes(c.fd), false)
            return true
        })
        assert.strictEqual(fs.readFileSync(c.fdAgg, 'utf8'), 'x')
        assert.deepStrictEqual(fs.readdirSync(c.fd).sort(), ['agg', 'base'])
    })

    it('AF3 合併資料夾為目錄連結(Windows 之 junction 或符號連結): 沿用其目標, 不重建、不拒絕', function() {
        //W36: 連結資料夾不當成空而照常使用
        let c = ctx('af3')
        let target = path.join(c.fd, 'real')
        fs.mkdirSync(target, { recursive: true })
        fs.writeFileSync(path.join(target, 'keep.txt'), 'k', 'utf8')
        fs.symlinkSync(target, c.fdAgg, 'junction')
        run(c)
        assert.strictEqual(fs.lstatSync(c.fdAgg).isSymbolicLink(), true)
        assert.strictEqual(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'k')
        fs.rmdirSync(c.fdAgg) //只拆連結, 不動目標
        assert.strictEqual(fs.existsSync(target), true)
    })

    it('AF4 輸出之合併分段檔: 內容為目標根、修改時間為寫檔當下(供下次判定基底是否較新)', function() {
        //W37: 寫檔後之修改時間記為現在之時刻, 與基底分段檔之修改時間同一時鐘
        let today = ot.tz(Date.now(), tz).format('YYYY-MM-DD')
        let ds = ot.tz(`${today}T00:00:00`, tz).add(-3, 'day').format('YYYY-MM-DD')
        let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart: ds })
        let t0 = ot.tz(`${ds}T00:00:00`, tz).valueOf()
        let fmt = (ms) => ot.tz(ms, tz).format('YYYY-MM-DDTHH:mm:ss')
        let tag = ot.tz(t0, tz).format('YYYYMMDDHHmmss')
        let c = ctx('af4')
        let b = 2 * 3600 * 1000
        let rows = [0, 1, 2].map((i) => [fmt(t0 + i * b), '1', '2', '0.5', '1.5', '10', fmt(t0 + (i + 1) * b - 1000), '0', '1', '0', '0'].join(', '))
        fs.writeFileSync(path.join(c.fdBase, `${tag}.csv`), rows.join('\n'), 'utf8')
        let before = Date.now()
        let r = aggregateData({ fdBase: c.fdBase, fdAgg: c.fdAgg, plan, timeZone: tz, dayStart: ds, timeGrace: 60000 })
        assert.deepStrictEqual(r.segments, [{ tag, n: 1 }])
        let fp = path.join(c.fdAgg, `${tag}.csv`)
        let line = fs.readFileSync(fp, 'utf8')
        assert.strictEqual(line, [fmt(t0), '1', '2', '0.5', '1.5', '30', fmt(t0 + 6 * 3600 * 1000 - 1000), '0', '3', '0', '0'].join(', '))
        let ms = fs.statSync(fp).mtimeMs
        assert.ok(ms >= before - 2000 && ms <= Date.now() + 2000, `mtime ${ms} before ${before}`)
    })

    it('AF5 寫檔後以 utimesSync 將修改時間設為現在: 傳入之時間為有效之Date(無效之Date使修改時間不變)', function() {
        //W37: 寫檔後之 utimesSync 套在最終檔; 注入 fs.utimesSync 記下引數(新建檔之修改時間本即近於現在, 只由結果無法分辨)
        let today = ot.tz(Date.now(), tz).format('YYYY-MM-DD')
        let ds = ot.tz(`${today}T00:00:00`, tz).add(-3, 'day').format('YYYY-MM-DD')
        let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart: ds })
        let t0 = ot.tz(`${ds}T00:00:00`, tz).valueOf()
        let fmt = (ms) => ot.tz(ms, tz).format('YYYY-MM-DDTHH:mm:ss')
        let tag = ot.tz(t0, tz).format('YYYYMMDDHHmmss')
        let c = ctx('af5')
        let b = 2 * 3600 * 1000
        let rows = [0, 1, 2].map((i) => [fmt(t0 + i * b), '1', '2', '0.5', '1.5', '10', fmt(t0 + (i + 1) * b - 1000), '0', '1', '0', '0'].join(', '))
        fs.writeFileSync(path.join(c.fdBase, `${tag}.csv`), rows.join('\n'), 'utf8')
        let calls = []
        let real = fs.utimesSync
        fs.utimesSync = (...args) => {
            calls.push(args)
            return real(...args)
        }
        let before = Date.now()
        try {
            aggregateData({ fdBase: c.fdBase, fdAgg: c.fdAgg, plan, timeZone: tz, dayStart: ds, timeGrace: 60000 })
        }
        finally {
            fs.utimesSync = real
        }
        assert.strictEqual(calls.length, 1)
        assert.ok(String(calls[0][0]).endsWith(`${tag}.csv`), String(calls[0][0]))
        for (let i of [1, 2]) {
            assert.ok(calls[0][i] instanceof Date, `arg ${i}`)
            let t = calls[0][i].getTime()
            assert.ok(Number.isFinite(t) && t >= before - 2000 && t <= Date.now() + 2000, `arg ${i} ${t}`)
        }
    })

})
