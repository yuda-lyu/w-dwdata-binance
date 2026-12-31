import assert from 'assert'
import fs from 'fs'
import path from 'path'
import ot from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import aggregateData, { decSum } from '../src/aggregateData.mjs'
import { getIntervalPlan } from '../src/intervals.mjs'


ot.extend(utc)
ot.extend(timezone)


//規格出處: saveData 之 JSDoc「合併之規則」(開=首根之開、高=最高、低=最低、收=末根之收, 量、成交額、筆數、主動買入量與額=十進位精確加總, 小數位數取各根之最大者; 開始時間=首根之開始時間, 結束時間=末根之結束時間)與 aggregateData 之 missing
//各 it 之註解標明對應之規格句

let fdRoot = './test/_tmp/unit-aggregateData'
let H = 3600 * 1000


describe('unit-aggregateData', function() {

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        let fdTmp = path.dirname(path.resolve(fdRoot))
        try {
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

    it('A1 合併規則: 負值之高低比較、小數位數不一之精確加總、分隔不帶空白之列; 基底缺一根之目標根不輸出並列為 gap', function() {
        //規格: 高=最高、低=最低(十進位比較, 含負值); 加總為十進位精確加總, 小數位數取各根之最大者; 基底各根不齊者不輸出, 記入 missing
        let tz = 'Asia/Taipei'
        let today = ot.tz(Date.now(), tz).format('YYYY-MM-DD')
        let dayStart = ot.tz(`${today}T00:00:00`, tz).add(-3, 'day').format('YYYY-MM-DD')
        let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart })
        assert.strictEqual(plan.base, '2hr')
        assert.strictEqual(plan.count, 3)
        let t0 = ot.tz(`${dayStart}T00:00:00`, tz).valueOf()
        let fmt = (ms) => ot.tz(ms, tz).format('YYYY-MM-DDTHH:mm:ss')
        let fdBase = path.resolve(fdRoot, 'T', 'price', '2hr')
        let fdAgg = path.resolve(fdRoot, 'T', 'price', plan.key)
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdBase, { recursive: true })
        let b = 2 * H
        let row = (i, o, h, l, c, v, q, n, tb, tq, sp = ' ') => [fmt(t0 + i * b), o, h, l, c, v, fmt(t0 + (i + 1) * b - 1000), q, n, tb, tq].join(`,${sp}`)
        //高: 0.5 > 0.25 > 0.125, 低: -0.5 < -0.25 < -0.125; 若比較時不對齊小數位數(以 5、25、125 之整數比), 極值會誤取 0.125 與 -0.125
        let rows = [
            row(0, '0.1', '0.5', '-0.5', '0.2', '1.5', '0', '1', '0.1', '10'),
            row(1, '0.2', '0.25', '-0.25', '0.15', '2.25', '0', '2', '0.02', '0.5', ''),
            row(2, '0.15', '0.125', '-0.125', '0.125', '3', '0', '3', '0.003', '0.25'),
            row(3, '5.1', '5.9', '5.0', '5.5', '11', '0', '4', '1', '1'),
            //第 4 根缺
            row(5, '6.1', '6.9', '6.0', '6.5', '12', '0', '5', '1', '1'),
        ]
        let fpB = `${fdBase}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`
        fs.writeFileSync(fpB, rows.join('\n'), 'utf8')
        let r = aggregateData({ fdBase, fdAgg, plan, timeZone: tz, dayStart, timeGrace: 60000 })
        let out = fs.readFileSync(`${fdAgg}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`, 'utf8').split('\n')
        //目標根 A(第 0~2 根): 開=0.1、高=0.5、低=-0.5、收=0.125、量=6.75、成交額=0、筆數=6、主動買入量=0.123、主動買入額=10.75
        assert.strictEqual(out[0], [fmt(t0), '0.1', '0.5', '-0.5', '0.125', '6.75', fmt(t0 + 6 * H - 1000), '0', '6', '0.123', '10.75'].join(', '))
        //目標根 B(第 3~5 根)缺第 4 根: 不輸出, missing 為 gap
        assert.strictEqual(out.length, 1)
        //缺之基底根無紀錄且其分段未列為本次請求失敗(成因全為 unknown): 不附成因欄, 同既有
        assert.deepStrictEqual(r.missing[0], { time: fmt(t0 + 6 * H), have: 2, need: 3, reason: 'gap' })
        assert.deepStrictEqual(r.segments, [{ tag: ot.tz(t0, tz).format('YYYYMMDDHHmmss'), n: 1 }])
        assert.strictEqual(r.timeLast, fmt(t0))
        assert.strictEqual(r.timeKeep, undefined)
    })

    it('A2 小數位數一致者之加總保留其位數(8 位), 加總為 0 者亦保留位數', function() {
        //規格: 小數位數取各根之最大者
        let tz = 'Asia/Taipei'
        let today = ot.tz(Date.now(), tz).format('YYYY-MM-DD')
        let dayStart = ot.tz(`${today}T00:00:00`, tz).add(-3, 'day').format('YYYY-MM-DD')
        let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart })
        let t0 = ot.tz(`${dayStart}T00:00:00`, tz).valueOf()
        let fmt = (ms) => ot.tz(ms, tz).format('YYYY-MM-DDTHH:mm:ss')
        let fdBase = path.resolve(fdRoot, 'T2', 'price', '2hr')
        let fdAgg = path.resolve(fdRoot, 'T2', 'price', plan.key)
        fs.mkdirSync(fdBase, { recursive: true })
        let b = 2 * H
        let row = (i, v, tb) => [fmt(t0 + i * b), '1.00000000', '2.00000000', '0.50000000', '1.50000000', v, fmt(t0 + (i + 1) * b - 1000), '0.00000000', i + 1, tb, '0.00000000'].join(', ')
        let rows = [row(0, '0.00000001', '0.00000000'), row(1, '0.99999999', '0.00000000'), row(2, '12.00000000', '0.00000000')]
        fs.writeFileSync(`${fdBase}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`, rows.join('\n'), 'utf8')
        aggregateData({ fdBase, fdAgg, plan, timeZone: tz, dayStart, timeGrace: 60000 })
        let out = fs.readFileSync(`${fdAgg}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`, 'utf8').split('\n')
        assert.strictEqual(out[0], [fmt(t0), '1.00000000', '2.00000000', '0.50000000', '1.50000000', '13.00000000', fmt(t0 + 6 * H - 1000), '0.00000000', '6', '0.00000000', '0.00000000'].join(', '))
    })

    it('A3 加總為負(含小數位數不一)時保留負號與位數, 加總恰為 0 者不帶負號', function() {
        //規格: 十進位精確加總(含負值), 小數位數取各根之最大者
        let tz = 'Asia/Taipei'
        let today = ot.tz(Date.now(), tz).format('YYYY-MM-DD')
        let dayStart = ot.tz(`${today}T00:00:00`, tz).add(-3, 'day').format('YYYY-MM-DD')
        let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart })
        let t0 = ot.tz(`${dayStart}T00:00:00`, tz).valueOf()
        let fmt = (ms) => ot.tz(ms, tz).format('YYYY-MM-DDTHH:mm:ss')
        let fdBase = path.resolve(fdRoot, 'T3', 'price', '2hr')
        let fdAgg = path.resolve(fdRoot, 'T3', 'price', plan.key)
        fs.mkdirSync(fdBase, { recursive: true })
        let b = 2 * H
        let row = (i, v, n, tb, tq) => [fmt(t0 + i * b), '1.0', '2.0', '0.5', '1.5', v, fmt(t0 + (i + 1) * b - 1000), '0', n, tb, tq].join(', ')
        let rows = [row(0, '-5.5', '-3', '-1', '-1'), row(1, '2', '1', '0.5', '0.25'), row(2, '1', '1', '0.5', '0.25')]
        fs.writeFileSync(`${fdBase}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`, rows.join('\n'), 'utf8')
        aggregateData({ fdBase, fdAgg, plan, timeZone: tz, dayStart, timeGrace: 60000 })
        let out = fs.readFileSync(`${fdAgg}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`, 'utf8').split('\n')
        //量: -5.5+2+1=-2.5; 筆數: -3+1+1=-1; 主動買入量: -1+0.5+0.5=0.0(不為 -0.0); 主動買入額: -1+0.25+0.25=-0.50
        assert.strictEqual(out[0], [fmt(t0), '1.0', '2.0', '0.5', '1.5', '-2.5', fmt(t0 + 6 * H - 1000), '0', '-1', '0.0', '-0.50'].join(', '))
    })

    it('A5 加總為十進位精確值(不經浮點、不捨入、不用指數寫法): 以整數運算獨立重算之隨機案與界線案逐字相同', function() {
        //規格: 量、成交額、筆數、主動買入量與額=十進位精確加總, 小數位數取各根之最大者
        //oracle, 各值乘以10^位數後以BigInt相加, 再插回小數點
        let oracle = (ss) => {
            let scale = Math.max(...ss.map((s) => (s.split('.')[1] || '').length))
            let v = 0n
            for (let s of ss) {
                let [a, b = ''] = s.replace('-', '').split('.')
                v += BigInt(`${a}${b.padEnd(scale, '0')}`) * (s[0] === '-' ? -1n : 1n)
            }
            let t = String(v < 0n ? -v : v).padStart(scale + 1, '0')
            return `${v < 0n ? '-' : ''}${scale > 0 ? `${t.slice(0, -scale)}.${t.slice(-scale)}` : t}`
        }
        //rnd, 固定種子之亂數(可重現)
        let seed = 20261229
        let rnd = (n) => {
            seed = (seed * 48271) % 2147483647
            return seed % n
        }
        let digits = (n) => Array.from({ length: n }, () => rnd(10)).join('')
        for (let i = 0; i < 3000; i++) {
            let ss = Array.from({ length: 1 + rnd(24) }, () => {
                let b = rnd(4) === 0 ? '' : `.${digits(1 + rnd(20))}`
                return `${rnd(3) === 0 ? '-' : ''}${rnd(5) === 0 ? '0' : digits(1 + rnd(25))}${b}`
            })
            assert.strictEqual(decSum(ss), oracle(ss), ss.join(' '))
        }
        //手算之界線: 浮點會有誤差者、相消為0(不帶負號而保留位數)、極大與極小相加、補0之位數
        for (let [ss, exp] of [
            [['0.1', '0.2'], '0.3'],
            [['-0.00', '0'], '0.00'],
            [['-1.5', '1.50'], '0.00'],
            [['1000000000000000000000000', '0.00000000000000000001'], '1000000000000000000000000.00000000000000000001'],
            [['0.00000000000000000001'], '0.00000000000000000001'],
            [['1.10', '2.2'], '3.30'],
            [['007.5'], '7.5'],
        ]) {
            assert.strictEqual(decSum(ss), exp, ss.join(' '))
        }
    })

    it('A6 高與低之比較為十進位精確比較: 只差第20位小數、整數部分超過浮點精度、位數不同而值相等(取先出現者)皆正確', function() {
        //規格: 高=最高、低=最低
        let tz = 'Asia/Taipei'
        let today = ot.tz(Date.now(), tz).format('YYYY-MM-DD')
        let dayStart = ot.tz(`${today}T00:00:00`, tz).add(-3, 'day').format('YYYY-MM-DD')
        let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart })
        let t0 = ot.tz(`${dayStart}T00:00:00`, tz).valueOf()
        let fmt = (ms) => ot.tz(ms, tz).format('YYYY-MM-DDTHH:mm:ss')
        let b = 2 * H
        let cases = [
            //[三根之高, 三根之低, 應得之高, 應得之低]
            [['1.00000000000000000001', '1.00000000000000000002', '1.0'], ['0.5', '0.49999999999999999999', '0.50000000000000000000'], '1.00000000000000000002', '0.49999999999999999999'],
            [['90071992547409920', '90071992547409921', '90071992547409919'], ['90071992547409910', '90071992547409909', '90071992547409911'], '90071992547409921', '90071992547409909'],
            [['2.0', '2.00', '2'], ['1', '1.0', '1.00'], '2.0', '1'],
            [['-0.1', '-0.09', '-0.11'], ['-0.2', '-0.19', '-0.21'], '-0.09', '-0.21'],
        ]
        for (let [i, [hs, ls, hi, lo]] of cases.entries()) {
            let fdBase = path.resolve(fdRoot, `T6-${i}`, 'price', '2hr')
            let fdAgg = path.resolve(fdRoot, `T6-${i}`, 'price', plan.key)
            fs.mkdirSync(fdBase, { recursive: true })
            let rows = hs.map((h, k) => [fmt(t0 + k * b), '1.0', h, ls[k], '1.5', '1', fmt(t0 + (k + 1) * b - 1000), '0', '1', '0', '0'].join(', '))
            fs.writeFileSync(`${fdBase}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`, rows.join('\n'), 'utf8')
            aggregateData({ fdBase, fdAgg, plan, timeZone: tz, dayStart, timeGrace: 60000 })
            let out = fs.readFileSync(`${fdAgg}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`, 'utf8').split('\n')[0].split(', ')
            assert.deepStrictEqual([out[2], out[3]], [hi, lo], `第${i}案`)
        }
    })

    it('A7 加總收科學記號: 不經浮點, 小數位數以寫成非指數寫法者計, 取各根之最大者; 以整數運算獨立重算之隨機案與手算案逐字相同', function() {
        //規格W5: 同一數值判定(isKlineNum)收下之寫法皆精確加總
        //oracle, 各值化為「整數乘以10^-位數」後以BigInt相加
        let oracle = (ss) => {
            let vs = ss.map((s) => {
                let [m, e = '0'] = s.replace(/^[+-]/, '').toLowerCase().split('e')
                let [a, b = ''] = m.split('.')
                let p = b.length - Number(e) //位數, 負者代表尾端補0
                let n = BigInt(`${a}${b}${'0'.repeat(Math.max(-p, 0))}`)
                return { n: s[0] === '-' ? -n : n, p: Math.max(p, 0) }
            })
            let scale = Math.max(...vs.map((v) => v.p))
            let v = vs.reduce((t, { n, p }) => t + n * 10n ** BigInt(scale - p), 0n)
            let t = String(v < 0n ? -v : v).padStart(scale + 1, '0')
            return `${v < 0n ? '-' : ''}${scale > 0 ? `${t.slice(0, -scale)}.${t.slice(-scale)}` : t}`
        }
        let seed = 20261231
        let rnd = (n) => {
            seed = (seed * 48271) % 2147483647
            return seed % n
        }
        let digits = (n) => Array.from({ length: n }, () => rnd(10)).join('')
        for (let i = 0; i < 3000; i++) {
            let ss = Array.from({ length: 1 + rnd(24) }, () => {
                let b = rnd(4) === 0 ? '' : `.${digits(1 + rnd(20))}`
                let e = rnd(3) === 0 ? '' : `${rnd(2) === 0 ? 'e' : 'E'}${['', '+', '-'][rnd(3)]}${rnd(31)}`
                return `${['-', '', '', '+'][rnd(4)]}${rnd(5) === 0 ? '0' : digits(1 + rnd(25))}${b}${e}`
            })
            assert.strictEqual(decSum(ss), oracle(ss), ss.join(' '))
        }
        for (let [ss, exp] of [
            [['1e-7', '2E-7', '0E-8'], '0.00000030'],
            [['0E-8'], '0.00000000'],
            [['0E-8', '-0E-8'], '0.00000000'],
            [['1.50e-3'], '0.00150'],
            [['.5e-3'], '0.0005'],
            [['1.5e3', '0.5'], '1500.5'],
            [['1e+21', '1'], '1000000000000000000001'], //浮點之1e21加1仍為1e21
            [['12345678901234567890.123456789e-3', '1e-12'], '12345678901234567.890123456790'],
            [['1e-20', '1e20'], '100000000000000000000.00000000000000000001'],
            [['1.', '.5', '+2'], '3.5'],
        ]) {
            assert.strictEqual(decSum(ss), exp, ss.join(' '))
        }
        //指數極小之0: 小數位數有上限(1000), 不因一個0產出巨大之字串
        for (let s of ['0E-1000', '0E-1001', '0E-999999999', '0E-9999999999']) {
            let r = decSum([s, '1'])
            assert.deepStrictEqual([r.length, r.slice(0, 4), Number(r)], [1002, '1.00', 1], s)
        }
        assert.strictEqual(decSum(['0E-999', '1']).length, 1001)
    })

    //mergeOf, 以三根2hr合併一根6hr, cells為各根之九個數值欄, seps為各根之分隔字串; 回傳 { line(合併檔首列之各欄, 無檔為null), missing(首根之missing, 無則undefined) }
    let mergeOf = (id, cells, { seps = [], eol = '\n' } = {}) => {
        let tz = 'Asia/Taipei'
        let today = ot.tz(Date.now(), tz).format('YYYY-MM-DD')
        let dayStart = ot.tz(`${today}T00:00:00`, tz).add(-3, 'day').format('YYYY-MM-DD')
        let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart })
        let t0 = ot.tz(`${dayStart}T00:00:00`, tz).valueOf()
        let fmt = (ms) => ot.tz(ms, tz).format('YYYY-MM-DDTHH:mm:ss')
        let tag = ot.tz(t0, tz).format('YYYYMMDDHHmmss')
        let fdBase = path.resolve(fdRoot, id, 'price', '2hr')
        let fdAgg = path.resolve(fdRoot, id, 'price', plan.key)
        fs.mkdirSync(fdBase, { recursive: true })
        let b = 2 * H
        let rows = cells.map((c, i) => [fmt(t0 + i * b), ...c.slice(0, 5), fmt(t0 + (i + 1) * b - 1000), ...c.slice(5)].join(seps[i] === undefined ? ', ' : seps[i]))
        fs.writeFileSync(`${fdBase}/${tag}.csv`, rows.join(eol), 'utf8')
        let r = aggregateData({ fdBase, fdAgg, plan, timeZone: tz, dayStart, timeGrace: 60000 })
        let fp = `${fdAgg}/${tag}.csv`
        return {
            line: fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8').split('\n')[0].split(', ') : null,
            missing: r.missing.find((v) => v.time === fmt(t0)),
        }
    }
    let nine = (v) => Array.from({ length: 9 }, () => v)

    it('A8 基底之數值收科學記號與交易所實際出現之各種寫法: 高低為精確比較而輸出原字串, 量等為精確加總', function() {
        //規格W5; 交易所實際出現之寫法: 帶8位小數、負值、整數字串(K線分段檔), 0E-8(公開資料檔, 見帳本W27)
        let cases = [
            //[三根之各九欄(開高低收量、額、筆數、主動買入量與額), 應得之九欄]
            [[['1e-7', '2E-7', '0E-8', '3e-7', '1e-7', '4e2', '5', '1e-7', '0E-8'], ['5', '1.9e-7', '1e-9', '6', '2E-7', '1', '7', '0E-8', '0E-8'], ['7', '0.00000021', '-1e-9', '8e-8', '0E-8', '0.5', '9', '1e1', '0E-8']], ['1e-7', '0.00000021', '-1e-9', '8e-8', '0.00000030', '401.5', '21', '10.00000010', '0.00000000']],
            [[['84531.72000000', '84600.00000000', '84500.10000000', '84550.00000000', '12.50000000', '1056646.50000000', '720', '6.25000000', '528323.25000000'], ['84550.00000000', '84600.00000001', '84500.09999999', '84560.00000000', '0.00000001', '0.00000000', '1', '0.00000000', '0.00000000'], ['84560.00000000', '84560.00000000', '84560.00000000', '84560.00000000', '0', '0', '0', '0', '0']], ['84531.72000000', '84600.00000001', '84500.09999999', '84560.00000000', '12.50000001', '1056646.50000000', '721', '6.25000000', '528323.25000000']],
            [[['-0.00043777', '0.00042008', '-0.00098395', '-0.00053575', '0', '0', '720', '0', '0'], ['-0.00053575', '-0.00001', '-0.00098396', '-0.0002', '0', '0', '720', '0', '0'], ['-0.0002', '0.0001', '-0.0003', '0.00005', '0', '0', '720', '0', '0']], ['-0.00043777', '0.00042008', '-0.00098396', '0.00005', '0', '0', '2160', '0', '0']],
            //只差浮點分辨不出之末位
            [[nine('1.00000000000000000001e-3'), nine('1.00000000000000000002e-3'), nine('0.001')], ['1.00000000000000000001e-3', '1.00000000000000000002e-3', '0.001', '0.001', ...Array.from({ length: 5 }, () => '0.00300000000000000000003')]],
        ]
        for (let [i, [cells, exp]] of cases.entries()) {
            let { line, missing } = mergeOf(`T8-${i}`, cells)
            assert.deepStrictEqual([missing, line && line.filter((v, k) => k !== 0 && k !== 6)], [undefined, exp], `第${i}案`)
        }
    })

    it('A9 基底之數值前後另帶空白者為invalidBase(同下載之判定); 分隔帶不帶一個空白、CRLF與檔尾換行照收', function() {
        //規格W5: 分段檔以', '分隔, 只去分隔所帶之一個空白
        for (let [i, v] of [' 1', '1 ', '\t1', '1\t', '\u30001', '1\u00a0'].entries()) {
            for (let k = 0; k < 9; k++) {
                let bad = nine('1')
                bad[k] = v
                let { line, missing } = mergeOf(`T9-${i}-${k}`, [nine('1'), bad, nine('1')])
                assert.deepStrictEqual([line, missing && missing.reason], [null, 'invalidBase'], `第${k}個數值欄為${JSON.stringify(v)}`)
            }
        }
        let exp = ['1', '1', '1', '1', '3', '3', '3', '3', '3']
        for (let [id, o] of [['a', { seps: [',', ', ', ','] }], ['b', { eol: '\r\n' }], ['c', { eol: '\n\n' }]]) {
            let { line, missing } = mergeOf(`T9-${id}`, [nine('1'), nine('1'), nine('1')], o)
            assert.deepStrictEqual([missing, line.filter((v, k) => k !== 0 && k !== 6)], [undefined, exp], id)
        }
        //非數值之寫法照舊為invalidBase
        for (let [i, v] of ['0x10', 'NaN', 'Infinity', 'a', '--1', '1e', '1e400'].entries()) {
            let { line, missing } = mergeOf(`T9-x${i}`, [nine('1'), nine(v), nine('1')])
            assert.deepStrictEqual([line, missing && missing.reason], [null, 'invalidBase'], v)
        }
    })

    it('A4 本輪無任何目標根可輸出而合併分段檔已存在: 不改寫該檔, timeLast 仍為檔內末列', function() {
        //規格: timeLast 與 timeKeep 為最新兩根已輸出目標根之開始時間(已輸出者含既有合併分段檔內者); 基底擷取於收棒前之目標根不輸出
        let tz = 'Asia/Taipei'
        let today = ot.tz(Date.now(), tz).format('YYYY-MM-DD')
        let dayStart = ot.tz(`${today}T00:00:00`, tz).add(-3, 'day').format('YYYY-MM-DD')
        let plan = getIntervalPlan('6hr', { timeZone: tz, dayStart })
        let t0 = ot.tz(`${dayStart}T00:00:00`, tz).valueOf()
        let fmt = (ms) => ot.tz(ms, tz).format('YYYY-MM-DDTHH:mm:ss')
        let fdBase = path.resolve(fdRoot, 'T4', 'price', '2hr')
        let fdAgg = path.resolve(fdRoot, 'T4', 'price', plan.key)
        fs.mkdirSync(fdBase, { recursive: true })
        let b = 2 * H
        let row = (i) => [fmt(t0 + i * b), '1.0', '2.0', '0.5', '1.5', `${i}.5`, fmt(t0 + (i + 1) * b - 1000), '0', i, '0', '0'].join(', ')
        let fpB = `${fdBase}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`
        let fpA = `${fdAgg}/${ot.tz(t0, tz).format('YYYYMMDDHHmmss')}.csv`
        fs.writeFileSync(fpB, [row(0), row(1), row(2)].join('\n'), 'utf8')
        let r1 = aggregateData({ fdBase, fdAgg, plan, timeZone: tz, dayStart, timeGrace: 60000 })
        assert.strictEqual(r1.timeLast, fmt(t0))
        let c1 = fs.readFileSync(fpA, 'utf8')
        //基底檔改為擷取於收棒前(修改時間為 1970 年): 第 0 根目標根不再可輸出
        fs.utimesSync(fpB, new Date(0), new Date(0))
        let r2 = aggregateData({ fdBase, fdAgg, plan, timeZone: tz, dayStart, timeGrace: 60000 })
        assert.deepStrictEqual(r2.segments, [])
        assert.strictEqual(r2.missing[0].reason, 'notFinal')
        assert.strictEqual(fs.readFileSync(fpA, 'utf8'), c1)
        assert.strictEqual(r2.timeLast, fmt(t0))
        assert.strictEqual(r2.timeKeep, undefined)
    })

})
