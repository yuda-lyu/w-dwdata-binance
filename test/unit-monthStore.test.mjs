import assert from 'assert'
import fs from 'fs'
import path from 'path'
import * as ms from '../src/monthStore.mjs'
import * as sf from '../src/saveFunding.mjs'
import * as sm from '../src/saveMetrics.mjs'


//規格: sgud/rule/rulebook.md W33(月檔存檔之單一實作: 資金費率與metrics以store參數共用)、W19與W29(不合格月檔之刪除: 本次取完、全部寫成、取得至少一筆、整月在請求起點之後、該月無任何筆, 且刪除前重讀仍不合格)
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

let quiet = (f) => {
    let log = console.log
    console.log = () => {}
    try {
        return f()
    }
    finally {
        console.log = log
    }
}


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
            let w = quiet(() => ms.saveMonthRows(fd, rows, TZ, store, sc, t('2024-02-01T00:00:00'), true))
            assert.deepStrictEqual([w.saveError, w.saveErrorMs, w.segments, fs.existsSync(path.join(fd, `${MAR}.csv`))], [true, t('2024-02-05T00:00:00'), [], false])
            fs.rmSync(path.join(fd, `${FEB}.csv`), { recursive: true })
            fs.writeFileSync(path.join(fd, `${FEB}.csv`), 'garbage', 'utf8')
            assert.throws(() => ms.readMonthRows(fd, TZ, store), (e) => e.message === `invalid ${side.label} file: ${FEB}.csv`)
        })

    }

})
