import assert from 'assert'
import fs from 'fs'
import path from 'path'
import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import aggregateData from '../src/aggregateData.mjs'
import { getIntervalPlan } from '../src/intervals.mjs'
import { withFault, snap } from './tools/fsFault.mjs'


ot.extend(utc)
ot.extend(timezone)


//規格: sgud/rule/rulebook.md W36(資料夾為目錄連結者照常使用、建不起來以固定訊息拒絕、先於讀寫)、W43(讀不到基底分段檔或既有之合併分段檔者失敗, 不以較少之根重寫合併檔)
//aggregateData 之合併資料夾(fdAgg): 不存在者建立; 為目錄連結者沿用; 被檔案占用者以固定訊息 'failed to create the data folder' 拋出(不帶路徑), 先於讀基底與寫檔
//aggregateData 讀各檔(AF6~AF9): 讀不到狀態或內容者以固定訊息拋出(不帶路徑), 合併檔不變, 恢復後再跑一次得正確結果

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

//CODES, 注入之錯誤碼; MSG_STATE、MSG_READ, 讀不到狀態、內容之固定訊息; brief, 錯誤之訊息與錯誤碼
let CODES = ['EPERM', 'EBUSY']
let MSG_STATE = 'failed to read the state of a data file'
let MSG_READ = 'failed to read a data file'
let brief = (err) => (err ? [err.message, err.code] : null)

//world, 兩個合併分段(6hr, 每段12天; k0為舊段, k1為最新段)與其4個基底分段(2hr, 每段4天; j0~j2屬k0, j3屬k1), 先合併一次
//回傳 { fdBase, fdAgg, fpB(j), fpA(k), go(), rowsA(k), rowOf(i, tail) }
let world = (name) => {
    let H = 3600 * 1000
    let D = 24 * H
    let b = 2 * H
    let today = ot.tz(Date.now(), tz).format('YYYY-MM-DD')
    let ds = ot.tz(`${today}T00:00:00`, tz).add(-14, 'day').format('YYYY-MM-DD')
    let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart: ds })
    let t0 = ot.tz(`${ds}T00:00:00`, tz).valueOf()
    let fmt = (ms) => ot.tz(ms, tz).format('YYYY-MM-DDTHH:mm:ss')
    let tagOf = (ms) => ot.tz(ms, tz).format('YYYYMMDDHHmmss')
    let c = ctx(name)
    let fpB = (j) => path.join(c.fdBase, `${tagOf(t0 + j * 4 * D)}.csv`)
    let fpA = (k) => path.join(c.fdAgg, `${tagOf(t0 + k * 12 * D)}.csv`)
    //rowOf, 第i根基底(自t0起)之列, 各欄逐筆相異; vol為量
    let rowOf = (i, vol = `${i}.01`) => [fmt(t0 + i * b), `${i}.1`, `${i}.9`, `${i}.0`, `${i}.5`, vol, fmt(t0 + (i + 1) * b - 1000), `${i}.02`, `${i + 3}`, `${i}.03`, `${i}.04`].join(', ')
    //writeB, 寫基底分段j之已收棒加寬限之各根
    let writeB = (j, vol) => {
        let n = Math.min(48, Math.floor((Date.now() - 60000 - (t0 + j * 4 * D)) / b))
        fs.writeFileSync(fpB(j), Array.from({ length: n }, (v, i) => rowOf(j * 48 + i, vol)).join('\n'), 'utf8')
    }
    let go = () => aggregateData({ fdBase: c.fdBase, fdAgg: c.fdAgg, plan, timeZone: tz, dayStart: ds, timeGrace: 60000 })
    let rowsA = (k) => fs.readFileSync(fpA(k), 'utf8').split('\n')
    for (let j = 0; j < 4; j++) {
        writeB(j)
    }
    go()
    assert.strictEqual(rowsA(0).length, 48, '前提: 舊合併分段為48根')
    return { fdBase: c.fdBase, fdAgg: c.fdAgg, fpB, fpA, writeB, go, rowsA }
}

//older, 將某檔之修改時間設為n秒前(供製造基底較新或較舊)
let older = (fp, n) => fs.utimesSync(fp, new Date(), new Date(Date.now() - n * 1000))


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

    it('AF6 讀不到既有之合併分段檔(判定是否重算之取狀態、讀入時之取狀態、讀內容、取修改時間)時拋固定訊息, 合併檔不變(基底已不全者不得以較少之根重寫); 恢復後照常沿用', function() {
        //W43: 當成不存在即重算, 而基底分段檔可能已不全 ⇒ 合併檔以較少之根覆寫
        let c = world('af6')
        fs.rmSync(c.fpB(0)) //基底第一段已移除: 舊合併分段沿用既有內容, 重算只得32根
        let before = [snap(c.fdBase), snap(c.fdAgg)]
        for (let [fn, from, msg] of [['lstatSync', 1, MSG_STATE], ['lstatSync', 2, MSG_STATE], ['readFileSync', 1, MSG_READ], ['statSync', 1, MSG_STATE]]) {
            for (let code of CODES) {
                let id = `${fn} 第${from}次 ${code}`
                let w = withFault([{ fn, fp: c.fpA(0), code, from, times: 1 }], c.go)
                assert.deepStrictEqual([w.hits, w.r, brief(w.err)], [[1], undefined, [msg, code]], id)
                assert.deepStrictEqual([snap(c.fdBase), snap(c.fdAgg)], before, `${id} 檔案不變`)
            }
        }
        c.go()
        assert.strictEqual(c.rowsA(0).length, 48, '恢復後: 沿用既有內容')
        //對照: 合併檔確實不存在者由現有之基底重算
        fs.rmSync(c.fpA(0))
        c.go()
        assert.strictEqual(c.rowsA(0).length, 32)
    })

    it('AF7 判定基底是否較新時讀不到基底分段檔之狀態(取狀態、取修改時間)即拋固定訊息, 合併檔不變(不當成基底不存在而沿用舊內容); 恢復後以較新之基底重算', function() {
        //W43: 沿用之條件為所需之基底分段檔皆不較新; 讀不到者無從判定
        let c = world('af7')
        older(c.fpA(0), 60)
        c.writeB(1, '7') //基底第二段有較新之內容
        for (let j of [0, 2]) {
            older(c.fpB(j), 120)
        }
        let before = snap(c.fdAgg)
        for (let fn of ['lstatSync', 'statSync']) {
            for (let code of CODES) {
                let w = withFault([{ fn, fp: c.fpB(1), code, times: 1 }], c.go)
                assert.deepStrictEqual([w.hits, w.r, brief(w.err)], [[1], undefined, [MSG_STATE, code]], `${fn} ${code}`)
                assert.deepStrictEqual(snap(c.fdAgg), before, `${fn} ${code} 合併檔不變`)
            }
        }
        c.go()
        assert.strictEqual(c.rowsA(0)[16].split(', ')[5], '21', '恢復後: 量為三根 7 之和')
        assert.strictEqual(c.rowsA(0).length, 48)
    })

    it('AF8 重算時讀不到基底分段檔(取狀態、取修改時間、讀內容)即拋固定訊息, 不以缺該段之各根重寫合併檔; 恢復後為48根', function() {
        //W43: 當成不存在則合併檔由48根變為32根
        let c = world('af8')
        for (let j of [1, 2]) {
            older(c.fpB(j), 120)
        }
        older(c.fpA(0), 60)
        c.writeB(0, '7') //基底第一段較新 ⇒ 重算舊合併分段; 判定時取一次狀態, 重算時再取一次
        let before = snap(c.fdAgg)
        for (let [fn, from, msg] of [['lstatSync', 2, MSG_STATE], ['statSync', 2, MSG_STATE], ['readFileSync', 1, MSG_READ]]) {
            for (let code of CODES) {
                let id = `${fn} 第${from}次 ${code}`
                let w = withFault([{ fn, fp: c.fpB(0), code, from, times: 1 }], c.go)
                assert.deepStrictEqual([w.hits, w.r, brief(w.err)], [[1], undefined, [msg, code]], id)
                assert.deepStrictEqual(snap(c.fdAgg), before, `${id} 合併檔不變`)
            }
        }
        c.go()
        assert.deepStrictEqual([c.rowsA(0).length, c.rowsA(0)[0].split(', ')[5]], [48, '21'], '恢復後')
    })

    it('AF9 最新合併分段無可輸出之根而讀不到其既有檔時拋固定訊息(不當成無內容); 判定後被刪除之檔視為不存在', function() {
        //W43: timeLast 與 timeKeep 取自既有檔; ENOENT 與讀不到分開
        let c = world('af9')
        let r0 = c.go()
        fs.utimesSync(c.fpB(3), new Date(0), new Date(0)) //最新段之基底改為擷取於收棒前: 無可輸出之根
        let before = snap(c.fdAgg)
        for (let [fn, msg] of [['lstatSync', MSG_STATE], ['readFileSync', MSG_READ]]) {
            for (let code of CODES) {
                let w = withFault([{ fn, fp: c.fpA(1), code, times: 1 }], c.go)
                assert.deepStrictEqual([w.hits, w.r, brief(w.err)], [[1], undefined, [msg, code]], `${fn} ${code}`)
                assert.deepStrictEqual(snap(c.fdAgg), before, `${fn} ${code} 合併檔不變`)
            }
        }
        let r1 = c.go()
        assert.deepStrictEqual([r1.timeLast, r1.timeKeep, r1.segments], [r0.timeLast, r0.timeKeep, []], '恢復後取自既有檔')
        //判定之後、讀取之前被刪除: 最新段視為無內容, 舊段由基底重算
        let w = withFault([{ fn: 'readFileSync', fp: c.fpA(1), code: 'ENOENT' }], c.go)
        assert.deepStrictEqual([w.hits, w.err, w.r.timeLast < r0.timeLast], [[1], null, true])
        for (let fn of ['statSync', 'readFileSync']) {
            w = withFault([{ fn, fp: c.fpA(0), code: 'ENOENT', times: 1 }], c.go)
            assert.deepStrictEqual([w.hits, w.err, w.r.segments.map((v) => v.n)], [[1], null, [48]], fn)
        }
        //基底分段檔於判定之後被刪除: 同不存在, 不拋
        for (let fn of ['statSync', 'readFileSync']) {
            w = withFault([{ fn, fp: c.fpB(3), code: 'ENOENT', times: 1 }], c.go)
            assert.deepStrictEqual([w.hits, w.err], [[1], null], fn)
        }
    })

})
