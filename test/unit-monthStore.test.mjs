import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { format } from 'util'
import * as ms from '../src/monthStore.mjs'
import * as sf from '../src/saveFunding.mjs'
import * as sm from '../src/saveMetrics.mjs'
import { withFault, snap } from './tools/fsFault.mjs'


//規格: sgud/rule/rulebook.md W33(月檔存檔之單一實作: 資金費率與metrics以store參數共用)、W19與W29(不合格月檔之刪除: 本次取完、全部寫成、取得至少一筆、整月在請求起點之後、該月無任何筆, 且刪除前重讀仍不合格)、W43(讀不到月檔或其資料夾者失敗, 不當成不存在或不合格)
//以兩個實際之store(FUNDING_STORE、METRICS_STORE)直接呼叫共用函數; 新模組以命名空間匯入(修前版無此檔時整檔載入失敗, 即為紅)
//暫存於 test/_tmp/unit-monthStore/(測試後刪除)

let fdRoot = path.resolve('./test/_tmp/unit-monthStore')
let TZ = 'UTC'
let FEB = '20240201000000'
let MAR = '20240301000000'
let t = (iso) => Date.parse(`${iso}Z`)

//各store之新取得之一筆(依時刻與序號逐筆相異)與其月檔之內容
let SIDES = [
    {
        label: 'funding',
        store: () => sf.FUNDING_STORE,
        newOf: (ms0, i) => ({ symbol: 'X', fundingTime: ms0, fundingRate: `0.000${100 + i}`, markPrice: `${30000 + i}.5`, rateType: i % 2 ? 'Special' : 'Regular' }),
    },
    {
        label: 'metrics',
        store: () => sm.METRICS_STORE,
        newOf: (ms0, i) => ({ timeMs: ms0, values: [`${100 + i}.1`, `${200 + i}.2`, i % 3 ? `1.${i}` : '', `2.${i}`, '0E-8', `0.${i}9`] }),
    },
]

//setup, 2月之合格月檔(3筆)與3月之不合格月檔; 回傳 { fd, sc, febRows }
let setup = (side, name) => {
    let fd = path.join(fdRoot, side.label, name)
    fs.rmSync(fd, { recursive: true, force: true })
    fs.mkdirSync(fd, { recursive: true })
    let store = side.store()
    let febRows = [t('2024-02-10T00:00:00'), t('2024-02-11T08:00:00'), t('2024-02-12T16:00:00')].map((v, i) => side.newOf(v, i))
    fs.writeFileSync(path.join(fd, `${FEB}.csv`), febRows.map((v) => store.formatLine(v, TZ)).join('\n'), 'utf8')
    fs.writeFileSync(path.join(fd, `${MAR}.csv`), 'garbage', 'utf8')
    let sc = ms.scanMonths(fd, TZ, store)
    return { fd, sc, febRows }
}

//capture, 執行並收集console.log實際印出之各則文字(Error含堆疊); 回傳 { r(f之回傳), outs }
let capture = (f) => {
    let log = console.log
    let outs = []
    console.log = (...a) => {
        outs.push(format(...a))
    }
    try {
        return { r: f(), outs }
    }
    finally {
        console.log = log
    }
}

let quiet = (f) => capture(f).r

//READS, 讀一個月檔之三個步驟(取狀態、取大小、讀內容)與讀不到時之固定訊息; CODES, 注入之錯誤碼; TIMES, 持續失敗與只失敗一次(重讀之後續步驟照常)
let READS = [['lstatSync', 'failed to read the state of a data file'], ['statSync', 'failed to read the state of a data file'], ['readFileSync', 'failed to read a data file']]
let CODES = ['EPERM', 'EBUSY']
let TIMES = [Infinity, 1]

//eachRead, 逐一以 (fn, msg, code, times, 案名) 執行
let eachRead = (f) => {
    for (let [fn, msg] of READS) {
        for (let code of CODES) {
            for (let times of TIMES) {
                f(fn, msg, code, times, `${fn} ${code} ${times === 1 ? '一次' : '持續'}`)
            }
        }
    }
}

//brief, 錯誤之固定訊息與錯誤碼
let brief = (err) => (err ? [err.message, err.code] : null)


describe('unit-monthStore', function() {

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    for (let side of SIDES) {

        it(`MS1 ${side.label}: scanMonths之續抓起點為合格之最新月檔之末筆, 較新之不合格月檔列於invalidNewer`, function() {
            //W33: scanMonths(與W19、W29之續抓同一實作)
            let { sc, febRows } = setup(side, 'ms1')
            let store = side.store()
            assert.strictEqual(sc.cursor.timeMs, store.msOfNew(febRows[2]))
            assert.deepStrictEqual(sc.invalidNewer, [MAR])
        })

        it(`MS2 ${side.label}: 本次取完且有取得、3月整月在起點之後而無筆 → 刪除不合格之3月檔; 未取完、無任何筆時不刪`, function() {
            //W19、W29: 刪除之條件(正對照與兩個反對照)
            let store = side.store()
            let a = setup(side, 'ms2a')
            let again = [a.febRows[2]] //續抓自末筆(含)重取得之一筆
            let w = ms.saveMonthRows(a.fd, again, TZ, store, a.sc, store.msOfNew(a.febRows[2]), true)
            assert.deepStrictEqual([w.saveError, w.added, fs.existsSync(path.join(a.fd, `${MAR}.csv`))], [false, 0, false], '取完且有取得: 刪除')
            let b = setup(side, 'ms2b')
            ms.saveMonthRows(b.fd, again, TZ, store, b.sc, store.msOfNew(b.febRows[2]), false)
            assert.strictEqual(fs.readFileSync(path.join(b.fd, `${MAR}.csv`), 'utf8'), 'garbage', '未取完: 不刪')
            let c = setup(side, 'ms2c')
            ms.saveMonthRows(c.fd, [], TZ, store, c.sc, store.msOfNew(c.febRows[2]), true)
            assert.strictEqual(fs.readFileSync(path.join(c.fd, `${MAR}.csv`), 'utf8'), 'garbage', '無任何筆: 不刪')
        })

        it(`MS3 ${side.label}: 刪除前重讀 — 掃描之後另一次呼叫已把3月檔寫成合格者, 不刪且內容不變`, function() {
            //W19、W29: 刪除前重讀仍不合格才刪(同時進行之另一次呼叫可能已寫入合格之內容)
            let store = side.store()
            let { fd, sc, febRows } = setup(side, 'ms3')
            assert.deepStrictEqual(sc.invalidNewer, [MAR], '前提: 掃描時3月檔不合格')
            let marText = [side.newOf(t('2024-03-02T00:00:00'), 7), side.newOf(t('2024-03-03T00:00:00'), 8)].map((v) => store.formatLine(v, TZ)).join('\n')
            fs.writeFileSync(path.join(fd, `${MAR}.csv`), marText, 'utf8') //他次呼叫於掃描後寫入
            ms.saveMonthRows(fd, [febRows[2]], TZ, store, sc, store.msOfNew(febRows[2]), true)
            assert.ok(fs.existsSync(path.join(fd, `${MAR}.csv`)), '合格之3月檔不得被刪')
            assert.strictEqual(fs.readFileSync(path.join(fd, `${MAR}.csv`), 'utf8'), marText)
            assert.strictEqual(ms.readMonthRows(fd, TZ, store).length, 5)
        })

        it(`MS4 ${side.label}: 寫檔失敗即停(其後之月不寫), 回saveError與失敗之月之首筆時刻; 讀取時不合格之月檔訊息含label`, function() {
            //W33: saveMonthRows之寫檔失敗、readMonthRows之訊息
            let store = side.store()
            let fd = path.join(fdRoot, side.label, 'ms4')
            fs.rmSync(fd, { recursive: true, force: true })
            fs.mkdirSync(path.join(fd, `${FEB}.csv`), { recursive: true }) //2月檔之路徑為資料夾
            let rows = [side.newOf(t('2024-02-05T00:00:00'), 1), side.newOf(t('2024-03-05T00:00:00'), 2)]
            let sc = ms.scanMonths(fd, TZ, store)
            let { r: w, outs } = capture(() => ms.saveMonthRows(fd, rows, TZ, store, sc, t('2024-02-01T00:00:00'), true))
            //W42: 固定前綴、月檔名稱(不含根資料夾之路徑)與錯誤類別及代碼(目標為資料夾者由wsemi給EISDIR), 不印原始訊息與堆疊
            assert.deepStrictEqual(outs, [`can not save file unit-monthStore/${side.label}/ms4/${FEB}.csv (Error EISDIR)`])
            assert.deepStrictEqual([w.saveError, w.saveErrorMs, w.segments, fs.existsSync(path.join(fd, `${MAR}.csv`))], [true, t('2024-02-05T00:00:00'), [], false])
            fs.rmSync(path.join(fd, `${FEB}.csv`), { recursive: true })
            fs.writeFileSync(path.join(fd, `${FEB}.csv`), 'garbage', 'utf8')
            assert.throws(() => ms.readMonthRows(fd, TZ, store), (e) => e.message === `invalid ${side.label} file: ${FEB}.csv`)
        })

        it(`MS9 ${side.label}: 月檔之資料夾為目錄連結(junction)時視為存在: listMonthTags、scanMonths、readMonthRows 與直接路徑之結果相同(不當成空而每次從頭重抓), mergeMonth 寫入連結指向之資料夾`, function() {
            //W33、W36(P1): 列舉一律跟進連結; 1.0.105以前以不跟進連結之 fsIsFolder 判定, 連結被當成不存在
            let store = side.store()
            let { fd, sc, febRows } = setup(side, 'ms9')
            let lk = path.join(fdRoot, side.label, 'ms9-link')
            fs.rmSync(lk, { recursive: true, force: true })
            fs.symlinkSync(fd, lk, 'junction')
            try {
                assert.notStrictEqual(fs.realpathSync.native(lk).toLowerCase(), lk.toLowerCase(), '前提: 確為目錄連結')
                assert.deepStrictEqual(ms.listMonthTags(lk), [FEB, MAR])
                let sl = ms.scanMonths(lk, TZ, store)
                assert.deepStrictEqual(sl, sc, '與直接路徑之掃描相同(續抓之起點與不合格之較新月檔)')
                assert.strictEqual(sl.cursor.timeMs, store.msOfNew(febRows[2]))
                fs.rmSync(path.join(fd, `${MAR}.csv`)) //3月之不合格檔移除後, 2月檔經連結讀得
                assert.strictEqual(ms.readMonthRows(lk, TZ, store).length, 3)
                //mergeMonth: 經連結寫入指向之資料夾, 既有各列原樣保留
                let add = side.newOf(t('2024-02-20T00:00:00'), 9)
                let r = ms.mergeMonth(lk, FEB, [add], TZ, store)
                assert.deepStrictEqual([r.n, r.added], [4, 1])
                assert.strictEqual(fs.readFileSync(path.join(fd, `${FEB}.csv`), 'utf8').split('\n').length, 4)
                assert.strictEqual(ms.readMonthRows(fd, TZ, store).length, 4)
            }
            finally {
                fs.rmdirSync(lk) //只拆連結
            }
            assert.strictEqual(fs.existsSync(path.join(fd, `${FEB}.csv`)), true, '連結目標完好')
        })

        it(`MS10 ${side.label}: 資料夾建不起來(其路徑之上層為檔案)時 mergeMonth 以固定訊息拋(不帶路徑), 不寫檔; saveMonthRows 回 saveError`, function() {
            //W33、W36(P1): 建夾之結果須檢查, 建不起來即以固定訊息失敗(修前不檢查, 到寫檔才以含路徑之系統錯誤失敗)
            let store = side.store()
            let base = path.join(fdRoot, side.label, 'ms10')
            fs.rmSync(base, { recursive: true, force: true })
            fs.mkdirSync(base, { recursive: true })
            fs.writeFileSync(path.join(base, 'blocker'), 'SECRET-CONTENT')
            let fd = path.join(base, 'blocker', 'sub')
            let add = side.newOf(t('2024-02-20T00:00:00'), 9)
            assert.throws(() => ms.mergeMonth(fd, FEB, [add], TZ, store), (err) => err.message === 'failed to create the data folder')
            assert.deepStrictEqual(fs.readdirSync(base), ['blocker'])
            assert.strictEqual(fs.readFileSync(path.join(base, 'blocker'), 'utf8'), 'SECRET-CONTENT')
            let w = quiet(() => ms.saveMonthRows(fd, [add], TZ, store, { cursor: null, invalidNewer: [] }, t('2024-02-01T00:00:00'), true))
            assert.deepStrictEqual([w.saveError, w.saveErrorMs, w.segments, w.added], [true, t('2024-02-20T00:00:00'), [], 0])
        })

        it(`MS11 ${side.label}: 不合格月檔之刪除遇占用類錯誤(EBUSY)有界重試後成功; 重試用盡仍失敗者保留該檔並印 can not remove file(不拋)`, function() {
            //W33、W19、W29(BN9): 刪除經 wsemi fsDeleteFileSafe(占用類錯誤有界重試; 同步阻塞等待, 本套件為排程批次工具, 可接受)
            let store = side.store()
            let unlink0 = fs.unlinkSync
            let calls = 0
            let busy = (n) => {
                calls = 0
                fs.unlinkSync = (p, ...a) => {
                    if (path.basename(String(p)) === `${MAR}.csv` && calls++ < n) {
                        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
                    }
                    return unlink0(p, ...a)
                }
            }
            try {
                //前2次占用: 重試後成功
                let a = setup(side, 'ms11a')
                busy(2)
                quiet(() => ms.saveMonthRows(a.fd, [a.febRows[2]], TZ, store, a.sc, store.msOfNew(a.febRows[2]), true))
                assert.deepStrictEqual([calls, fs.existsSync(path.join(a.fd, `${MAR}.csv`))], [3, false], '第3次嘗試成功, 檔已刪')
                //每次皆占用: 用盡後保留, 不拋
                let b = setup(side, 'ms11b')
                busy(1000)
                let { outs } = capture(() => ms.saveMonthRows(b.fd, [b.febRows[2]], TZ, store, b.sc, store.msOfNew(b.febRows[2]), true))
                assert.strictEqual(fs.readFileSync(path.join(b.fd, `${MAR}.csv`), 'utf8'), 'garbage', '用盡後保留')
                assert.ok(calls >= 2, `重試過: ${calls}`)
                //W42: 固定前綴、月檔名稱(不含根資料夾之路徑)與錯誤類別、代碼, 不印原始訊息與堆疊
                assert.deepStrictEqual(outs, [`can not remove file unit-monthStore/${side.label}/ms11b/${MAR}.csv (Error EBUSY)`])
            }
            finally {
                fs.unlinkSync = unlink0
            }
        })

        it(`MS12 ${side.label}: 月檔寫入遇占用類錯誤(EBUSY)有界重試後成功, 重試用盡以固定訊息拋(不帶路徑, 錯誤碼於 code), 目標維持原內容且不留暫存檔`, function() {
            //W33(P4): 原子寫入經 wsemi fsWriteTextAtomic(同夾暫存檔再改名, 占用類錯誤有界重試)
            let store = side.store()
            let { fd, febRows } = setup(side, 'ms12')
            let fp = path.join(fd, `${FEB}.csv`)
            let before = fs.readFileSync(fp, 'utf8')
            let add = side.newOf(t('2024-02-20T00:00:00'), 9)
            let rename0 = fs.renameSync
            let calls = 0
            let busy = (n) => {
                calls = 0
                fs.renameSync = (a, b) => {
                    if (path.basename(String(b)) === `${FEB}.csv` && calls++ < n) {
                        throw Object.assign(new Error(`busy ${a}`), { code: 'EBUSY' })
                    }
                    return rename0(a, b)
                }
            }
            try {
                busy(2)
                let r = ms.mergeMonth(fd, FEB, [add], TZ, store)
                assert.deepStrictEqual([r.added, calls], [1, 3], '第3次嘗試成功')
                assert.strictEqual(fs.readFileSync(fp, 'utf8').split('\n').length, febRows.length + 1)
                let after = fs.readFileSync(fp, 'utf8')
                busy(1000)
                let add2 = side.newOf(t('2024-02-21T00:00:00'), 10)
                assert.throws(() => ms.mergeMonth(fd, FEB, [add2], TZ, store), (err) => err.message === 'failed to write the month file' && err.code === 'EBUSY' && !err.message.includes(fd))
                assert.strictEqual(fs.readFileSync(fp, 'utf8'), after, '目標維持原內容')
                //W42: saveMonthRows印固定前綴、月檔名稱(不含根資料夾之路徑)與錯誤類別、代碼, 不印原始訊息與堆疊
                busy(1000)
                let { r: w, outs } = capture(() => ms.saveMonthRows(fd, [add2], TZ, store, { cursor: null, invalidNewer: [] }, t('2024-02-01T00:00:00'), true))
                assert.deepStrictEqual([w.saveError, outs], [true, [`can not save file unit-monthStore/${side.label}/ms12/${FEB}.csv (Error EBUSY)`]])
                assert.strictEqual(fs.readFileSync(fp, 'utf8'), after)
                assert.deepStrictEqual(fs.readdirSync(fd).filter((n) => !/^\d{14}\.csv$/.test(n)), [], '不留暫存檔')
                assert.notStrictEqual(before, after)
            }
            finally {
                fs.renameSync = rename0
            }
        })

        it(`MS14 ${side.label}: parseMonthFile 讀不到月檔(狀態、大小、內容)時拋固定訊息, 不回 null; null 只表示不存在或不合格; 檢查後被刪除者為 null`, function() {
            //W43(W33): 讀不到與不存在、不合格分開
            let store = side.store()
            let { fd } = setup(side, 'ms14')
            let fp = path.join(fd, `${FEB}.csv`)
            let before = snap(fd)
            eachRead((fn, msg, code, times, id) => {
                let w = withFault([{ fn, fp, code, times }], () => ms.parseMonthFile(fp, FEB, TZ, store))
                assert.deepStrictEqual([w.hits, w.r, brief(w.err)], [[1], undefined, [msg, code]], id)
            })
            assert.deepStrictEqual(snap(fd), before, '檔案不變')
            //檢查之後、讀取之前被他行程刪除: 視為不存在
            for (let fn of ['statSync', 'readFileSync']) {
                let w = withFault([{ fn, fp, code: 'ENOENT' }], () => ms.parseMonthFile(fp, FEB, TZ, store))
                assert.deepStrictEqual([w.hits, w.r, w.err], [[1], null, null], fn)
            }
            //對照: 不存在、為資料夾、不合格者為 null; 合格者照常
            fs.mkdirSync(path.join(fd, '20240401000000.csv'))
            assert.strictEqual(ms.parseMonthFile(path.join(fd, '20240501000000.csv'), '20240501000000', TZ, store), null, '不存在')
            assert.strictEqual(ms.parseMonthFile(path.join(fd, '20240401000000.csv'), '20240401000000', TZ, store), null, '資料夾')
            assert.strictEqual(ms.parseMonthFile(path.join(fd, `${MAR}.csv`), MAR, TZ, store), null, '不合格')
            assert.strictEqual(ms.parseMonthFile(fp, FEB, TZ, store).rows.length, 3)
        })

        it(`MS15 ${side.label}: scanMonths 讀不到最新之月檔時拋固定訊息(不列為不合格, 不退回較舊月檔之末筆續抓); 恢復後起點為該月檔之末筆`, function() {
            //W43(W19、W29): 掃描先於任何連網; 當成不合格會自較舊之末筆重抓, 並於取完後覆寫或刪除該檔
            let store = side.store()
            let { fd } = setup(side, 'ms15')
            let fp = path.join(fd, `${MAR}.csv`)
            let mar = [side.newOf(t('2024-03-02T00:00:00'), 7), side.newOf(t('2024-03-03T00:00:00'), 8)]
            fs.writeFileSync(fp, mar.map((v) => store.formatLine(v, TZ)).join('\n'), 'utf8')
            let before = snap(fd)
            eachRead((fn, msg, code, times, id) => {
                let w = withFault([{ fn, fp, code, times }], () => ms.scanMonths(fd, TZ, store))
                assert.deepStrictEqual([w.hits, w.r, brief(w.err)], [[1], undefined, [msg, code]], id)
            })
            assert.deepStrictEqual(snap(fd), before)
            let sc = ms.scanMonths(fd, TZ, store)
            assert.deepStrictEqual([sc.cursor.timeMs, sc.invalidNewer], [store.msOfNew(mar[1]), []], '恢復後')
        })

        it(`MS16 ${side.label}: 併入前重讀而讀不到既有之月檔時不寫(既有各筆不得被只含新筆之內容取代), 印 can not save file 並停止其後各月; 恢復後再跑一次即補齊`, function() {
            //W43(W19、W29、W33): mergeMonth 之重讀失敗同寫檔失敗
            //修前: 讀不到狀態者視為無既有各列, 以只含新筆之內容覆寫(3筆變1筆); 讀不到大小、內容者修前即不寫(防回歸)
            let store = side.store()
            eachRead((fn, msg, code, times, id) => {
                let { fd, sc, febRows } = setup(side, 'ms16')
                fs.rmSync(path.join(fd, `${MAR}.csv`))
                let fp = path.join(fd, `${FEB}.csv`)
                let before = snap(fd)
                let add = [side.newOf(t('2024-02-20T00:00:00'), 9), side.newOf(t('2024-03-05T00:00:00'), 10)]
                let go = () => ms.saveMonthRows(fd, [febRows[2], ...add], TZ, store, { cursor: sc.cursor, invalidNewer: [] }, store.msOfNew(febRows[2]), true)
                let outs = []
                let w = withFault([{ fn, fp, code, times }], () => {
                    let c = capture(go)
                    outs = c.outs
                    return c.r
                })
                assert.deepStrictEqual([w.hits, w.err], [[1], null], `${id} 前提: 命中`)
                assert.deepStrictEqual(snap(fd), before, `${id} 既有月檔不變, 其後之月不寫`)
                assert.deepStrictEqual([w.r.saveError, w.r.saveErrorMs, w.r.segments, w.r.added], [true, store.msOfNew(febRows[2]), [], 0], id)
                //W42: 固定前綴、月檔名稱與錯誤類別、代碼
                assert.deepStrictEqual(outs, [`can not save file unit-monthStore/${side.label}/ms16/${FEB}.csv (Error ${code})`], id)
                //恢復後: 同一批各筆再併入一次即補齊
                let r2 = quiet(go)
                assert.deepStrictEqual([r2.saveError, r2.added], [false, 2], id)
                assert.deepStrictEqual(ms.readMonthRows(fd, TZ, store).map((v) => v.timeMs), [...febRows, ...add].map((v) => store.msOfNew(v)), id)
            })
        })

        it(`MS17 ${side.label}: 刪除不合格月檔前重讀而讀不到時不刪除, 印 can not remove file(不拋); 期間由另一次呼叫寫成之合格內容完好`, function() {
            //W43(W19、W29): 讀不到不得當成不合格而刪除
            //修前: 讀不到狀態者視為不合格而刪除合格之檔; 讀不到大小、內容者修前即不刪(防回歸)
            let store = side.store()
            eachRead((fn, msg, code, times, id) => {
                let { fd, sc, febRows } = setup(side, 'ms17')
                assert.deepStrictEqual(sc.invalidNewer, [MAR], '前提: 掃描時3月檔不合格')
                let fp = path.join(fd, `${MAR}.csv`)
                let mar = [side.newOf(t('2024-03-02T00:00:00'), 7), side.newOf(t('2024-03-03T00:00:00'), 8)]
                fs.writeFileSync(fp, mar.map((v) => store.formatLine(v, TZ)).join('\n'), 'utf8') //他次呼叫於掃描後寫入
                let before = snap(fd)
                let outs = []
                let w = withFault([{ fn, fp, code, times }], () => {
                    let c = capture(() => ms.saveMonthRows(fd, [febRows[2]], TZ, store, sc, store.msOfNew(febRows[2]), true))
                    outs = c.outs
                    return c.r
                })
                assert.deepStrictEqual([w.hits, w.err], [[1], null], `${id} 前提: 命中`)
                assert.deepStrictEqual(snap(fd), before, `${id} 不刪除`)
                assert.strictEqual(w.r.saveError, false, id)
                assert.deepStrictEqual(outs, [`can not remove file unit-monthStore/${side.label}/ms17/${MAR}.csv (Error ${code})`], id)
                //恢復後: 該月檔為續抓之起點
                assert.strictEqual(ms.scanMonths(fd, TZ, store).cursor.timeMs, store.msOfNew(mar[1]), id)
            })
        })

        it(`MS18 ${side.label}: readMonthRows 讀不到任一月檔時拋固定訊息(不以 invalid 檔案之訊息表示, 不回傳部分之筆); 恢復後照常`, function() {
            //W43(W20、W30): 讀取函數之讀不到與不合格分開
            let store = side.store()
            let { fd } = setup(side, 'ms18')
            fs.rmSync(path.join(fd, `${MAR}.csv`))
            let fp = path.join(fd, `${FEB}.csv`)
            eachRead((fn, msg, code, times, id) => {
                let w = withFault([{ fn, fp, code, times }], () => ms.readMonthRows(fd, TZ, store))
                assert.deepStrictEqual([w.hits, w.r, brief(w.err)], [[1], undefined, [msg, code]], id)
            })
            assert.strictEqual(ms.readMonthRows(fd, TZ, store).length, 3)
        })

        it(`MS19 ${side.label}: 列舉月檔之資料夾失敗時拋 failed to read the data folder(不當成空而從頭重抓); 只取資料夾狀態失敗者不影響列舉; ENOENT、ENOTDIR 為空`, function() {
            //W43(W33、W36): 不先問是否為資料夾, 直接列舉並分辨錯誤碼
            let store = side.store()
            let { fd, sc } = setup(side, 'ms19')
            for (let code of [...CODES, 'EMFILE', 'EACCES']) {
                for (let f of [() => ms.listMonthTags(fd), () => ms.scanMonths(fd, TZ, store), () => ms.readMonthRows(fd, TZ, store)]) {
                    let w = withFault([{ fn: 'readdirSync', fp: fd, code }], f)
                    assert.deepStrictEqual([w.hits, w.r, brief(w.err)], [[1], undefined, ['failed to read the data folder', code]], code)
                }
            }
            for (let code of ['ENOENT', 'ENOTDIR']) {
                let w = withFault([{ fn: 'readdirSync', fp: fd, code }], () => ms.scanMonths(fd, TZ, store))
                assert.deepStrictEqual([w.hits, w.r, w.err], [[1], { cursor: null, invalidNewer: [] }, null], code)
            }
            //資料夾之狀態讀不到而仍可列舉: 結果照常(不得當成不是資料夾)
            for (let fn of ['lstatSync', 'statSync']) {
                let w = withFault([{ fn, fp: fd, code: 'EPERM' }], () => ms.scanMonths(fd, TZ, store))
                assert.deepStrictEqual([w.r, w.err], [sc, null], fn)
            }
        })

    }

    it('MS13 listMonthTags: 實體資料夾與指向資料夾之目錄連結(junction)列出月檔; 路徑為檔案、不存在、指向已不存在之連結為空; 檔名不符者不列', function() {
        //W33、W36: 資料夾可為目錄連結(連結若被當成不存在, 已下載之資料每次從頭重抓); 不是資料夾與不存在者為空(防回歸)
        let base = path.join(fdRoot, 'ms13')
        fs.rmSync(base, { recursive: true, force: true })
        let real = path.join(base, 'real')
        fs.mkdirSync(real, { recursive: true })
        for (let n of [`${MAR}.csv`, `${FEB}.csv`, `${FEB}.csv.123.tmp`, '20241301000000.csv', '20240202000000.csv', 'a.txt']) {
            fs.writeFileSync(path.join(real, n), 'x')
        }
        let lk = path.join(base, 'link')
        let gone = path.join(base, 'gone')
        let lk2 = path.join(base, 'link2')
        fs.mkdirSync(gone)
        fs.symlinkSync(real, lk, 'junction')
        fs.symlinkSync(gone, lk2, 'junction')
        fs.rmdirSync(gone)
        try {
            assert.notStrictEqual(fs.realpathSync.native(lk).toLowerCase(), lk.toLowerCase(), '前提: 確為目錄連結')
            assert.strictEqual(fs.existsSync(lk2), false, '前提: 連結之目標已不存在')
            assert.deepStrictEqual(ms.listMonthTags(real), [FEB, MAR])
            assert.deepStrictEqual(ms.listMonthTags(lk), [FEB, MAR], '指向資料夾之連結')
            assert.deepStrictEqual(ms.listMonthTags(path.join(lk, 'a.txt')), [], '連結內之檔案')
            assert.deepStrictEqual(ms.listMonthTags(path.join(base, 'none')), [], '不存在')
            assert.deepStrictEqual(ms.listMonthTags(lk2), [], '指向已不存在之連結')
        }
        finally {
            fs.rmdirSync(lk) //只拆連結
            fs.rmdirSync(lk2)
        }
        assert.strictEqual(fs.existsSync(path.join(real, `${FEB}.csv`)), true, '連結目標完好')
    })

    it('MS5 monthBounds: 起訖為該月與次月之1日00:00(依timeZone); 跨年、閏年2月; 固定偏移逐月同獨立算式; 有日光節約之時區相鄰兩月首尾相接', function() {
        //W19、W29: 月檔之各列須在其月之內; 第846項: 次月改以wsemi之addMonth求
        assert.deepStrictEqual(ms.monthBounds('20231201000000', 'UTC'), { startMs: t('2023-12-01T00:00:00'), endMs: t('2024-01-01T00:00:00') }, '跨年')
        assert.deepStrictEqual(ms.monthBounds('20240201000000', 'UTC'), { startMs: t('2024-02-01T00:00:00'), endMs: t('2024-03-01T00:00:00') }, '閏年2月')
        assert.deepStrictEqual(ms.monthBounds('20230201000000', 'UTC'), { startMs: t('2023-02-01T00:00:00'), endMs: t('2023-03-01T00:00:00') }, '平年2月')
        let tagOf = (y, m) => `${y}${String(m).padStart(2, '0')}01000000`
        let n = 0
        for (let y = 1971; y <= 2100; y++) {
            for (let m = 1; m <= 12; m++) {
                //對照: 該月與次月之1日00:00(UTC)減偏移; Date.UTC之月序可超過11而進位至次年
                for (let [tz, off] of [['UTC', 0], ['+05:30', 330]]) {
                    assert.deepStrictEqual(ms.monthBounds(tagOf(y, m), tz), { startMs: Date.UTC(y, m - 1, 1) - off * 60000, endMs: Date.UTC(y, m, 1) - off * 60000 }, `${tz} ${y}-${m}`)
                    n++
                }
            }
        }
        assert.strictEqual(n, 130 * 12 * 2)
        for (let tz of ['America/New_York', 'Europe/London', 'America/Havana', 'Australia/Lord_Howe']) {
            for (let y = 2019; y <= 2030; y++) {
                for (let m = 1; m <= 12; m++) {
                    let next = m === 12 ? tagOf(y + 1, 1) : tagOf(y, m + 1)
                    let a = ms.monthBounds(tagOf(y, m), tz)
                    let b = ms.monthBounds(next, tz)
                    assert.ok(Number.isFinite(a.startMs) && a.endMs === b.startMs && a.startMs < a.endMs, `${tz} ${y}-${m}`)
                }
            }
        }
    })

    it('MS6 monthBounds與parseMonthFile: 年份未滿1000之月檔名亦得有限之起訖, 其月之外之列使該檔不合格', function() {
        //W19、W29: 毫秒皆在該月之內; 第846項: 改用addMonth後次月一律為4位年份'YYYY-MM'(舊版以未補零之年份組字串, 起訖得NaN而不檢查該月)
        //nominal, 該年月1日00:00(UTC)
        let nominal = (y, m) => new Date(0).setUTCFullYear(y, m - 1, 1)
        for (let [tag, next, y, m] of [['00500101000000', '00500201000000', 50, 1], ['01000101000000', '01000201000000', 100, 1], ['05001201000000', '05010101000000', 500, 12], ['09991101000000', '09991201000000', 999, 11]]) {
            let a = ms.monthBounds(tag, TZ)
            let b = ms.monthBounds(next, TZ)
            assert.deepStrictEqual(a, { startMs: nominal(y, m), endMs: nominal(y, m + 1) }, `${tag} 起訖為該月(W41: 年份0000~0099不對映為1900~1999)`)
            assert.strictEqual(a.endMs, b.startMs, `${tag} 與次月相接`)
        }
        let side = SIDES[1] //metrics
        let store = side.store()
        let fd = path.join(fdRoot, side.label, 'ms6')
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
        let line = store.formatLine(side.newOf(t('2024-02-10T00:00:00'), 1), TZ)
        for (let tag of ['00500101000000', '05000101000000']) {
            let fp = path.join(fd, `${tag}.csv`)
            fs.writeFileSync(fp, line, 'utf8')
            assert.strictEqual(ms.parseMonthFile(fp, tag, TZ, store), null, `${tag}: 內含2024年之列`)
        }
        //前提: 同一列置於其所屬之月即合格
        let fp = path.join(fd, `${FEB}.csv`)
        fs.writeFileSync(fp, line, 'utf8')
        assert.strictEqual(ms.parseMonthFile(fp, FEB, TZ, store).rows.length, 1)
    })

    it('MS7 monthBounds: 9999年12月無次月(addMonth超出0000~9999回空字串), 訖為NaN', function() {
        //第846項: wsemi版超出年份範圍回''; 訖不可得而非他值(舊版自寫之10000年亦解析為NaN)
        let a = ms.monthBounds('99991201000000', TZ)
        assert.strictEqual(a.startMs, t('9999-12-01T00:00:00'))
        assert.ok(Number.isNaN(a.endMs), String(a.endMs))
        assert.deepStrictEqual(ms.monthBounds('99991101000000', TZ), { startMs: t('9999-11-01T00:00:00'), endMs: t('9999-12-01T00:00:00') })
        //無效之月(月檔名之正則不收, 公開入口不可達): 起訖皆為NaN(W41: 不存在之日期不進位為其他日期)
        assert.deepStrictEqual(ms.monthBounds('20241301000000', TZ), { startMs: NaN, endMs: NaN })
    })

    it('MS8 parseMonthFile: 中間列之時間字串為不存在之日期時刻者整檔不合格', function() {
        //W19、W29: 各列之時間字串; 第846項: 存在判定改用wsemi之istime(舊版只比對字面, 首末列另比對毫秒, 中間列放行)
        for (let side of SIDES) {
            let store = side.store()
            let { fd, febRows } = setup(side, 'ms8')
            let fp = path.join(fd, `${FEB}.csv`)
            let lines = febRows.map((v) => store.formatLine(v, TZ))
            assert.strictEqual(ms.parseMonthFile(fp, FEB, TZ, store).rows.length, 3, `${side.label} 前提: 合格`)
            for (let bad of ['2024-02-30T08:00:00', '2024-02-11T24:00:00', '9999-99-99T99:99:99']) {
                let mid = `${bad}${lines[1].slice(19)}`
                fs.writeFileSync(fp, [lines[0], mid, lines[2]].join('\n'), 'utf8')
                assert.strictEqual(ms.parseMonthFile(fp, FEB, TZ, store), null, `${side.label} ${bad}`)
            }
        }
    })

})
