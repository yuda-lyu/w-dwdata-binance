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
        //nominal, 該年月1日00:00(UTC); 古年份之dayjs時區解析與主機時區之歷史偏移有關, 故只要求相差不到一日
        let nominal = (y, m) => new Date(0).setUTCFullYear(y, m - 1, 1)
        for (let [tag, next, y, m] of [['01000101000000', '01000201000000', 100, 1], ['05001201000000', '05010101000000', 500, 12], ['09991101000000', '09991201000000', 999, 11]]) {
            let a = ms.monthBounds(tag, TZ)
            let b = ms.monthBounds(next, TZ)
            assert.ok(Math.abs(a.startMs - nominal(y, m)) < 86400000 && Math.abs(a.endMs - nominal(y, m + 1)) < 86400000, `${tag} 起訖為該月: ${a.startMs} ${a.endMs}`)
            assert.strictEqual(a.endMs, b.startMs, `${tag} 與次月相接`)
        }
        //年份0000~0099: dayjs之時區解析解為1900~1999(同fundingCommon之checkTime所記), 起訖有限且有序
        let c = ms.monthBounds('00500101000000', TZ)
        assert.deepStrictEqual(c, { startMs: t('1950-01-01T00:00:00'), endMs: t('1950-02-01T00:00:00') })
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
        //無效之月(月檔名之正則不收, 公開入口不可達): 無次月, 訖為NaN(舊版自寫之加法照算為下一年之1月)
        assert.ok(Number.isNaN(ms.monthBounds('20241301000000', TZ).endMs))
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
