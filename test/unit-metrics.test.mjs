import assert from 'assert'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import * as zip from '../src/readZip.mjs'
import * as dm from '../src/downloadMetrics.mjs'
import * as sm from '../src/saveMetrics.mjs'
import * as agf from '../src/aggregateFunding.mjs'
import * as fc from '../src/fundingCommon.mjs'
import * as opts from '../src/opts.mjs'
import aggregateFunding from '../src/aggregateFunding.mjs'
import WDwdataBinance from '../src/WDwdataBinance.mjs'
import { makeZip } from './tools/zipFixture.mjs'


//規格: sgud/rule/rulebook.md W27(日檔之zip與CSV)、W28(逐日下載之網址與執行參數)、W29(月檔之格式與檢查)、W31(依週期彙整)、W32(參數檢測)
//新模組以命名空間匯入(修前版無此檔時整檔載入失敗, 即為紅); 全程不連網(fetch換為記錄並拋錯之替身)

let fdRoot = path.resolve('./test/_tmp/unit-metrics')

let H = 3600 * 1000
let DAY = 24 * H

//HEAD, 交易所日檔之表頭(2020-09 ~ 2026-11之檔皆同, 逐字)
let HEAD = 'create_time,symbol,sum_open_interest,sum_open_interest_value,count_toptrader_long_short_ratio,sum_toptrader_long_short_ratio,count_long_short_ratio,sum_taker_long_short_vol_ratio'

//REAL, 交易所日檔之真實列(逐字): 2021-05-22(未加引號之空值與0E-8)、2022-11-08(""之空值與16位小數)、2026-11-30(22位小數之持倉量)
let REAL = {
    '2021-05-22': ['2021-05-22 04:25:00,BTCUSDT,0E-8,0E-8,,,,0.82412195', '2021-05-22 04:30:00,BTCUSDT,0E-8,0E-8,,,,0.79179073'],
    '2022-11-08': ['2022-11-08 00:00:00,BTCUSDT,130224.77500000,2679772164.40699700,"","",1.6901216013116547,0.7490844636', '2022-11-08 00:05:00,BTCUSDT,130227.34500000,2684766944.52000000,"","",1.6993253103057564,0.9494155325'],
    '2026-11-30': ['2026-11-30 00:00:00,BTCUSDT,99558.4860000000000000,5972104955.3702290000000000,3.74084999,2.08986300,3.25393239,1.26838400', '2026-11-30 00:05:00,BTCUSDT,99592.1860000000000000,5970113345.0816000000000000,3.71886621,2.08794600,3.23730668,0.55721700'],
}

//synthLine, 合成之一列(各欄逐列相異): 第i列為當日第i個5分鐘
let synthLine = (day, i, sym = 'TESTUSDT') => {
    let t = new Date(Date.parse(`${day}T00:00:00Z`) + i * 300000).toISOString().slice(0, 19).replace('T', ' ')
    let p = (k) => String((i * k) % 100000000).padStart(8, '0')
    return `${t},${sym},${1000 + i}.${p(7919)},${2000000 + i}.${p(104729)},1.${p(31)},2.${p(37)},3.${p(41)},0.${p(43)}`
}

//msgOf, 完整訊息之比對式
let msgOf = (m) => (e) => {
    assert.strictEqual(e.message, m)
    return true
}

//revoked, 已撤銷之Proxy(讀取即拋)
let revoked = () => {
    let r = Proxy.revocable({}, {})
    r.revoke()
    return r.proxy
}

//rec, 合成之一筆metrics(各欄逐筆相異)
let rec = (timeMs, i, over = {}) => ({
    timeMs,
    sumOpenInterest: 1000 + i,
    sumOpenInterestValue: 2000000 + i * 3,
    countToptraderLongShortRatio: 1 + i / 1000,
    sumToptraderLongShortRatio: 2 + i / 997,
    countLongShortRatio: 3 + i / 991,
    sumTakerLongShortVolRatio: i / 983,
    ...over,
})


describe('unit-metrics', function() {

    let fetchOrig = globalThis.fetch
    let fetchCalls = 0

    before(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
        //不連網: 任何請求皆記錄並拋錯
        globalThis.fetch = async () => {
            fetchCalls++
            throw new Error('unit-metrics: network is not allowed')
        }
    })

    after(function() {
        globalThis.fetch = fetchOrig
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    it('R1 readZipSingle: 單一項目之zip(deflate與儲存)取出原位元組; crc32同zlib.crc32; 結構不合、損毀、加密、ZIP64、解壓後長度或CRC不符、超過上限者為null', function() {
        //W27: 只收結構完整、單一項目、未加密、非ZIP64、方式0或8, 解壓後之長度與CRC32須相符, 超過上限不解壓
        let text = [HEAD, synthLine('2024-01-01', 0), synthLine('2024-01-01', 1)].join('\n') + '\n'
        let raw = Buffer.from(text, 'utf8')
        for (let method of [8, 0]) {
            let z = zip.readZipSingle(makeZip([{ name: 'TESTUSDT-metrics-2024-01-01.csv', data: raw, method }]), 1 << 20)
            assert.ok(z !== null, `方式${method}`)
            assert.strictEqual(z.name, 'TESTUSDT-metrics-2024-01-01.csv')
            assert.ok(z.data.equals(raw), `方式${method}之內容`)
        }
        assert.ok(zip.readZipSingle(makeZip([{ name: 'a.csv', data: raw }], { comment: 'note' }), 1 << 20) !== null, '檔尾註解')
        assert.ok(zip.readZipSingle(makeZip([{ name: 'a.csv', data: '' }]), 1 << 20).data.length === 0, '空檔')
        //crc32: 與zlib.crc32(獨立之實作)逐值相同
        let seed = 7
        for (let n of [0, 1, 2, 3, 255, 256, 1000, 65537]) {
            let b = Buffer.alloc(n)
            for (let i = 0; i < n; i++) {
                seed = (seed * 1103515245 + 12345) % 2147483648
                b[i] = seed & 0xff
            }
            assert.strictEqual(zip.crc32(b), zlib.crc32(b), `長度${n}`)
        }
        //不合格
        let good = makeZip([{ name: 'a.csv', data: raw }])
        //overlap, 儲存方式之項目把中央目錄所記之長度延伸4位元組至中央目錄之內, CRC亦依延伸後之位元組重算(只靠長度與CRC之檢查擋不住)
        let overlap = () => {
            let b = Buffer.from(makeZip([{ name: 'a.csv', data: raw, method: 0 }]))
            let cdOff = b.readUInt32LE(b.length - 22 + 16)
            let p = cdOff
            let st = 30 + 'a.csv'.length
            let len = raw.length + 4
            let crc = zlib.crc32(b.subarray(st, st + len))
            b.writeUInt32LE(crc, p + 16)
            b.writeUInt32LE(len, p + 20)
            b.writeUInt32LE(len, p + 24)
            assert.ok(st + len > cdOff, '前提: 資料區越過中央目錄')
            return b
        }
        let flip = Buffer.from(good)
        flip[40] ^= 0xff //壓縮資料中之一位元組(位移40, 見下方之前提)
        let big = Buffer.alloc(2 * 1024 * 1024, 0x30)
        let bad = [
            ['非Buffer(字串)', good.toString('latin1')],
            ['非Buffer(Uint8Array)', new Uint8Array(good)],
            ['null', null],
            ['過短', good.subarray(0, 21)],
            ['無EOCD', Buffer.concat([good.subarray(0, good.length - 22), Buffer.alloc(22)])],
            ['兩個項目', makeZip([{ name: 'a.csv', data: raw }, { name: 'b.csv', data: raw }])],
            ['本磁碟項目數不符', makeZip([{ name: 'a.csv', data: raw }], { nDisk: 2 })],
            ['加密', makeZip([{ name: 'a.csv', data: raw }], { flags: 1 })],
            ['不支援之壓縮方式', makeZip([{ name: 'a.csv', data: raw }], { method: 12 })],
            ['儲存而長度不符', makeZip([{ name: 'a.csv', data: raw, method: 0 }], { usizeDelta: 1 })],
            ['CRC不符', makeZip([{ name: 'a.csv', data: raw }], { crcDelta: 1 })],
            ['解壓長度多記1', makeZip([{ name: 'a.csv', data: raw }], { usizeDelta: 1 })],
            ['解壓長度少記1', makeZip([{ name: 'a.csv', data: raw }], { usizeDelta: -1 })],
            ['ZIP64之標記', makeZip([{ name: 'a.csv', data: raw }], { zip64: true })],
            ['本機標頭簽章', makeZip([{ name: 'a.csv', data: raw }], { badLocalSig: true })],
            ['中央目錄簽章', makeZip([{ name: 'a.csv', data: raw }], { badCdSig: true })],
            ['截斷(去掉末1位元組)', good.subarray(0, good.length - 1)],
            ['檔尾多出位元組', Buffer.concat([good, Buffer.from('x')])],
            ['壓縮資料損毀', flip],
            ['解壓後超過上限', makeZip([{ name: 'a.csv', data: big }])],
            ['資料區越過中央目錄(長度與CRC皆依越過之位元組)', overlap()],
        ]
        for (let [k, v] of bad) {
            assert.strictEqual(zip.readZipSingle(v, 1024 * 1024), null, k)
        }
        //前提: 壓縮資料損毀之案確實改到壓縮資料(本機標頭30+名稱5位元組之後、中央目錄46+5與EOCD 22位元組之前)
        let at = 40
        assert.ok(at >= 30 + 'a.csv'.length && at < good.length - 22 - (46 + 'a.csv'.length), '前提: 位移40在壓縮資料內')
        //上限恰等於解壓後長度者合格
        assert.ok(zip.readZipSingle(makeZip([{ name: 'a.csv', data: big }]), big.length) !== null, '恰等於上限')
        //中央目錄少記解壓長度而實際較長(高壓縮比): 解壓時以所記長度為上限而失敗, 不耗盡記憶體
        assert.strictEqual(zip.readZipSingle(makeZip([{ name: 'a.csv', data: big }], { usizeDelta: -(big.length - 10) }), 1024 * 1024), null, '解壓超過所記長度')
        //解壓之輸出上限即中央目錄所記之長度(結果同為null而記憶體不同, 故直接觀察傳給zlib之選項)
        let inflate = zlib.inflateRawSync
        let seen = []
        zlib.inflateRawSync = (b, o) => {
            seen.push(o && o.maxOutputLength)
            return inflate(b, o)
        }
        try {
            zip.readZipSingle(makeZip([{ name: 'a.csv', data: raw }]), 1 << 20)
            zip.readZipSingle(makeZip([{ name: 'a.csv', data: '' }]), 1 << 20)
        }
        finally {
            zlib.inflateRawSync = inflate
        }
        assert.deepStrictEqual(seen, [raw.length, 1], '輸出上限為所記之長度(0長度者以1)')
    })

    it('R2 parseMetricsCsv: 真實之列(空值""與未加引號、0E-8、多位小數)逐字取出; 依時刻遞增; 相同之重複列只留一列; 表頭順序不拘、多餘之欄略過; CRLF與BOM; 只有表頭為0列', function() {
        //W27: 欄位之字面與重複、排序之處置
        let p = dm.parseMetricsCsv([HEAD, ...REAL['2022-11-08']].join('\n') + '\n', 'BTCUSDT', '2022-11-08')
        assert.deepStrictEqual(p, {
            ok: true,
            rows: [
                { timeMs: Date.parse('2022-11-08T00:00:00Z'), values: ['130224.77500000', '2679772164.40699700', '', '', '1.6901216013116547', '0.7490844636'] },
                { timeMs: Date.parse('2022-11-08T00:05:00Z'), values: ['130227.34500000', '2684766944.52000000', '', '', '1.6993253103057564', '0.9494155325'] },
            ],
        })
        p = dm.parseMetricsCsv([HEAD, ...REAL['2021-05-22']].join('\n'), 'BTCUSDT', '2021-05-22')
        assert.deepStrictEqual(p.rows.map((r) => r.values), [['0E-8', '0E-8', '', '', '', '0.82412195'], ['0E-8', '0E-8', '', '', '', '0.79179073']])
        p = dm.parseMetricsCsv([HEAD, ...REAL['2026-11-30']].join('\n'), 'BTCUSDT', '2026-11-30')
        assert.deepStrictEqual(p.rows[0].values, ['99558.4860000000000000', '5972104955.3702290000000000', '3.74084999', '2.08986300', '3.25393239', '1.26838400'])
        //未排序(交易所2024-03以後部分之檔)與相同之重複列(BTCUSDT 2020-09~2021-05之檔多數每列兩次)
        let ls = [5, 2, 9, 2, 0, 9, 7].map((i) => synthLine('2024-01-01', i))
        p = dm.parseMetricsCsv([HEAD, ...ls].join('\n'), 'TESTUSDT', '2024-01-01')
        assert.deepStrictEqual(p.rows.map((r) => (r.timeMs - Date.parse('2024-01-01T00:00:00Z')) / 300000), [0, 2, 5, 7, 9])
        assert.deepStrictEqual(p.rows[1].values, synthLine('2024-01-01', 2).split(',').slice(2), '值逐欄對應(第2列)')
        //表頭順序不拘、多餘之欄略過(依欄名取值)
        let cols = HEAD.split(',')
        let order = [7, 0, 5, 1, 2, 6, 3, 4]
        let toRow = (line) => {
            let cs = line.split(',')
            return [...order.map((k) => cs[k]), 'EXTRA'].join(',')
        }
        let text = [[...order.map((k) => cols[k]), 'new_col'].join(','), ...[3, 1].map((i) => toRow(synthLine('2024-01-01', i)))].join('\r\n') + '\r\n'
        p = dm.parseMetricsCsv(text, 'TESTUSDT', '2024-01-01')
        assert.deepStrictEqual(p.rows.map((r) => r.values), [1, 3].map((i) => synthLine('2024-01-01', i).split(',').slice(2)), '依欄名取值(CRLF)')
        //BOM、只有表頭
        let bom = String.fromCharCode(0xfeff)
        assert.strictEqual(dm.parseMetricsCsv(`${bom}${HEAD}\n${synthLine('2024-01-01', 4)}`, 'TESTUSDT', '2024-01-01').rows.length, 1, 'BOM')
        assert.deepStrictEqual(dm.parseMetricsCsv(`${bom}${bom}${HEAD}\n${synthLine('2024-01-01', 4)}`, 'TESTUSDT', '2024-01-01'), { ok: false, reason: 'header' }, '前提: BOM之字元確實在首位(兩個BOM時第二個不去除)')
        assert.deepStrictEqual(dm.parseMetricsCsv(`${HEAD}\n`, 'TESTUSDT', '2024-01-01'), { ok: true, rows: [] }, '只有表頭')
        //指數寫法(有限數)合格
        let e = synthLine('2024-01-01', 6).split(',')
        e[7] = '1.5E+3'
        e[6] = '-2e-5'
        assert.deepStrictEqual(dm.parseMetricsCsv(`${HEAD}\n${e.join(',')}`, 'TESTUSDT', '2024-01-01').rows[0].values.slice(4), ['-2e-5', '1.5E+3'])
        //當日之首尾(00:00與23:55)合格
        assert.strictEqual(dm.parseMetricsCsv([HEAD, synthLine('2024-01-01', 0), synthLine('2024-01-01', 287)].join('\n'), 'TESTUSDT', '2024-01-01').rows.length, 2)
    })

    it('R3 parseMetricsCsv之不合格(固定之原因): 表頭缺欄或重複、欄數、引號、時刻之格式與範圍、交易對、數值、同時刻而值不同', function() {
        //W27: 不合格者整檔不合格(invalidResponse而重試), reason為固定字串
        let ok = synthLine('2024-01-01', 10)
        let at = (k, v) => {
            let cs = ok.split(',')
            cs[k] = v
            return cs.join(',')
        }
        let cases = [
            ['header', ''],
            ['header', '\n'],
            ['header', `${HEAD.replace('symbol,', '')}\n${ok}`],
            ['header', `${HEAD},symbol\n${ok},TESTUSDT`],
            ['header', `${HEAD.replace('count_long_short_ratio', 'count_long_short')}\n${ok}`],
            ['row', `${HEAD}\n${ok},1`],
            ['row', `${HEAD}\n${ok.split(',').slice(0, 7).join(',')}`],
            ['row', `${HEAD}\n${at(4, '1."5')}`],
            ['row', `${HEAD}\n${at(4, '"1.5')}`],
            ['row', `${HEAD}\n\n${ok}`],
            ['time', `${HEAD}\n${at(0, '2024-01-01T00:50:00')}`],
            ['time', `${HEAD}\n${at(0, '2024-01-01 0:50:00')}`],
            ['time', `${HEAD}\n${at(0, '2024-02-30 00:50:00')}`],
            ['time', `${HEAD}\n${at(0, '2024-01-01 24:00:00')}`],
            ['time', `${HEAD}\n${at(0, '2023-12-31 23:55:00')}`],
            ['time', `${HEAD}\n${at(0, '2024-01-02 00:00:00')}`],
            ['symbol', `${HEAD}\n${at(1, 'testusdt')}`],
            ['symbol', `${HEAD}\n${at(1, '')}`],
            ['value', `${HEAD}\n${at(2, 'abc')}`],
            ['value', `${HEAD}\n${at(3, 'NaN')}`],
            ['value', `${HEAD}\n${at(4, '1e999')}`],
            ['value', `${HEAD}\n${at(5, '0x10')}`],
            ['value', `${HEAD}\n${at(6, ' 1.5')}`],
            ['value', `${HEAD}\n${at(7, '.5')}`],
            ['value', `${HEAD}\n${at(7, '"abc"')}`],
            ['conflict', `${HEAD}\n${ok}\n${at(7, '0.1')}`],
            ['conflict', `${HEAD}\n${ok}\n${at(4, '')}`],
        ]
        for (let [reason, text] of cases) {
            assert.deepStrictEqual(dm.parseMetricsCsv(text, 'TESTUSDT', '2024-01-01'), { ok: false, reason }, `${reason} ${JSON.stringify(text.slice(-40))}`)
        }
        //前提: 未改之列合格
        assert.strictEqual(dm.parseMetricsCsv(`${HEAD}\n${ok}`, 'TESTUSDT', '2024-01-01').ok, true)
        //不存在之日期與24時: Date.parse會進位至次日(2024-02-30為03-01、02-29之24:00為03-01之00:00), 須以往返比對擋下(落在該日之內)
        let ok3 = synthLine('2024-03-01', 2)
        assert.strictEqual(dm.parseMetricsCsv(`${HEAD}\n${ok3}`, 'TESTUSDT', '2024-03-01').ok, true, '前提')
        for (let t of ['2024-02-30 00:10:00', '2024-02-29 24:00:00']) {
            assert.ok(Date.parse(`${t.replace(' ', 'T')}Z`) >= Date.parse('2024-03-01T00:00:00Z'), `前提: ${t}被進位至03-01`)
            assert.deepStrictEqual(dm.parseMetricsCsv(`${HEAD}\n${t}${ok3.slice(19)}`, 'TESTUSDT', '2024-03-01'), { ok: false, reason: 'time' }, t)
        }
        //第846項: 存在與否改以wsemi之istime判定; 平年之02-29(進位為03-01)、秒60、分60拒; 閏年與年份0000~0099之日照收
        for (let t of ['2023-02-29 00:10:00', '2024-03-01 00:00:60', '2024-03-01 00:60:00']) {
            let day = t.startsWith('2023') ? '2023-03-01' : '2024-03-01'
            assert.deepStrictEqual(dm.parseMetricsCsv(`${HEAD}\n${t}${synthLine(day, 2).slice(19)}`, 'TESTUSDT', day), { ok: false, reason: 'time' }, t)
        }
        //百年非閏年之02-29與小月之31日(Date.parse進位至次月1日, 落在該日內)
        for (let [t, day] of [['1900-02-29', '1900-03-01'], ['2100-02-29', '2100-03-01'], ['2024-04-31', '2024-05-01'], ['2024-06-31', '2024-07-01']]) {
            assert.deepStrictEqual(dm.parseMetricsCsv(`${HEAD}\n${t} 00:05:00${synthLine('2024-03-01', 2).slice(19)}`, 'TESTUSDT', day), { ok: false, reason: 'time' }, t)
        }
        for (let day of ['2024-02-29', '2000-02-29', '0000-02-29', '0050-03-04', '0100-01-01', '9999-12-31']) {
            let r = dm.parseMetricsCsv(`${HEAD}\n${day} 00:05:00${synthLine('2024-03-01', 3).slice(19)}`, 'TESTUSDT', day)
            assert.deepStrictEqual([r.ok, r.rows.length, r.rows[0].timeMs], [true, 1, Date.parse(`${day}T00:05:00Z`)], day)
        }
    })

    it('R4 parseMetricsZip: zip不合格為reason zip; 合格之zip依CSV判定; 解壓上限為LIMIT_CSV_BYTES', function() {
        //W27
        let text = [HEAD, synthLine('2024-01-01', 3)].join('\n')
        assert.strictEqual(dm.parseMetricsZip(makeZip([{ name: 'x.csv', data: text }]), 'TESTUSDT', '2024-01-01').ok, true)
        assert.deepStrictEqual(dm.parseMetricsZip(Buffer.from('<html>not found</html>'), 'TESTUSDT', '2024-01-01'), { ok: false, reason: 'zip' })
        assert.deepStrictEqual(dm.parseMetricsZip('PK', 'TESTUSDT', '2024-01-01'), { ok: false, reason: 'zip' }, '非Buffer')
        assert.deepStrictEqual(dm.parseMetricsZip(makeZip([{ name: 'x.csv', data: text }]), 'TESTUSDT', '2024-01-02'), { ok: false, reason: 'time' }, '日期不符')
        assert.strictEqual(dm.LIMIT_CSV_BYTES, 8 * 1024 * 1024)
        let pad = `${HEAD}\n`.padEnd(dm.LIMIT_CSV_BYTES + 1, '\n')
        assert.deepStrictEqual(dm.parseMetricsZip(makeZip([{ name: 'x.csv', data: pad }]), 'TESTUSDT', '2024-01-01'), { ok: false, reason: 'zip' }, '超過上限')
    })

    it('R5 metricsFileUrl: <endpoint>/<symbol>/<symbol>-metrics-<day>.zip; 路徑末尾之/可有可無; 查詢字串保留、#以後不用; 交易對以encodeURIComponent編碼', function() {
        //W28: 日檔之網址
        let f = dm.metricsFileUrl
        assert.strictEqual(f('https://data.binance.vision/data/futures/um/daily/metrics', 'BTCUSDT', '2024-01-01'), 'https://data.binance.vision/data/futures/um/daily/metrics/BTCUSDT/BTCUSDT-metrics-2024-01-01.zip')
        assert.strictEqual(f('https://data.binance.vision/data/futures/um/daily/metrics/', 'BTCUSDT', '2024-01-01'), 'https://data.binance.vision/data/futures/um/daily/metrics/BTCUSDT/BTCUSDT-metrics-2024-01-01.zip')
        assert.strictEqual(f('http://127.0.0.1:9/m?sig=a%2Fb&x=1#frag', '1000PEPEUSDT', '2020-09-01'), 'http://127.0.0.1:9/m/1000PEPEUSDT/1000PEPEUSDT-metrics-2020-09-01.zip?sig=a%2Fb&x=1')
        assert.strictEqual(f('http://h/', 'BTCUSDT_250328', '2025-01-02'), 'http://h/BTCUSDT_250328/BTCUSDT_250328-metrics-2025-01-02.zip')
        assert.strictEqual(f('http://h', '幣安USDT', '2025-01-02'), 'http://h/%E5%B9%A3%E5%AE%89USDT/%E5%B9%A3%E5%AE%89USDT-metrics-2025-01-02.zip')
        assert.strictEqual(f('http://h', 'a#b%c', '2025-01-02'), 'http://h/a%23b%25c/a%23b%25c-metrics-2025-01-02.zip')
    })

    it('R6 執行參數: timeRequestGap預設100(與資金費率之3500無關); 無limit; syncMetrics另讀timeSyncInterval(60000); 無效改用預設; opt.debug警告不含傳入之值', function() {
        //W28: 執行參數給了而無效改用預設(輸入檢測規格K3); 與資金費率共用readRunOpts
        let run = (fn, opt) => fc.readRunOpts(fn, opts.getReader(fn, opt), dm.METRICS_OPTS)
        let def = { fo: { retryTimes: 3, timeRetry: 1000, timeRetryMax: 60000, timeRequest: 30000 }, fu: { timeRequestGap: 100 }, useShowLog: false, timeSyncInterval: undefined }
        assert.deepStrictEqual(run('downloadMetrics', {}), def)
        assert.deepStrictEqual(run('saveMetrics', { limit: 5, timeRequestGap: null }), def, 'limit不適用')
        assert.deepStrictEqual(run('syncMetrics', {}), { ...def, timeSyncInterval: 60000 })
        assert.deepStrictEqual(run('syncMetrics', { timeRequestGap: '0', retryTimes: '1', timeSyncInterval: '5000', useShowLog: true }), { fo: { ...def.fo, retryTimes: 1 }, fu: { timeRequestGap: 0 }, useShowLog: true, timeSyncInterval: 5000 })
        for (let v of [-1, 2147483648, 'abc', 0.5, {}, true]) {
            assert.deepStrictEqual(run('downloadMetrics', { timeRequestGap: v }).fu, { timeRequestGap: 100 }, String(v))
        }
        //資金費率之預設不變(未給extraOpts)
        assert.deepStrictEqual(fc.readRunOpts('downloadFunding', opts.getReader('downloadFunding', {})).fu, { limit: 1000, timeRequestGap: 3500 })
        //警告
        getOptReader.resetWarned()
        let msgs = []
        run('saveMetrics', { timeRequestGap: 'SECRET-A', debug: true, funLog: (m) => msgs.push(m) })
        assert.deepStrictEqual(msgs, ['[w-dwdata-binance saveMetrics] invalid opt.timeRequestGap: must be an integer from 0 to 2147483647, using default 100'])
    })

    it('R7 月檔之一列與parseMetricsFile: 時間字串、毫秒、6欄原字串(空值為空欄); 合格之條件與不合格之各形', function() {
        //W29: 月檔之格式與檢查
        let r = { timeMs: Date.parse('2024-01-31T16:05:00Z'), values: ['1.5', '0E-8', '', '2.25', '3', ''] }
        assert.strictEqual(sm.formatMetricsLine(r, 'Asia/Taipei'), '2024-02-01T00:05:00, 1706717100000, 1.5, 0E-8, , 2.25, 3, ')
        let fd = path.join(fdRoot, 'r7')
        fs.mkdirSync(fd, { recursive: true })
        let tag = '20240201000000'
        let fp = path.join(fd, `${tag}.csv`)
        let rows = [0, 1, 7].map((i) => ({ timeMs: Date.parse('2024-01-31T16:00:00Z') + i * 300000, values: [`${i}.5`, `${i}0`, i === 1 ? '' : `1.${i}`, '2', '0E-8', `0.${i}`] }))
        let lines = rows.map((v) => sm.formatMetricsLine(v, 'Asia/Taipei'))
        fs.writeFileSync(fp, lines.join('\n'))
        let p = sm.parseMetricsFile(fp, tag, 'Asia/Taipei')
        assert.deepStrictEqual(p.rows.map((v) => [v.timeMs, v.values]), rows.map((v) => [v.timeMs, v.values]))
        assert.strictEqual(p.rows[0].time, '2024-02-01T00:00:00')
        fs.writeFileSync(fp, lines.join('\r\n') + '\r\n')
        assert.ok(sm.parseMetricsFile(fp, tag, 'Asia/Taipei') !== null, 'CRLF與檔尾換行')
        let bad = [
            ['空檔', ''],
            ['欄數', lines.map((l) => `${l}, 1`).join('\n')],
            ['時間字串', [lines[0].replace('T', ' '), ...lines.slice(1)].join('\n')],
            ['毫秒', [lines[0].replace('1706716800000', '17067168000.5'), ...lines.slice(1)].join('\n')],
            ['數值', [lines[0].replace(', 0.5', ', x'), ...lines.slice(1)].join('\n')],
            ['重複之時刻', [lines[0], lines[0], ...lines.slice(1)].join('\n')],
            ['遞減', [lines[1], lines[0], lines[2]].join('\n')],
            ['月外', [sm.formatMetricsLine({ timeMs: Date.parse('2024-01-31T15:55:00Z'), values: rows[0].values }, 'Asia/Taipei'), ...lines].join('\n')],
            ['時區不符(首列)', [sm.formatMetricsLine(rows[0], 'Asia/Tokyo'), ...lines.slice(1)].join('\n')],
        ]
        for (let [k, text] of bad) {
            fs.writeFileSync(fp, text)
            assert.strictEqual(sm.parseMetricsFile(fp, tag, 'Asia/Taipei'), null, k)
        }
        fs.writeFileSync(fp, lines.join('\n'))
        assert.strictEqual(sm.parseMetricsFile(fp, '20240200000000', 'Asia/Taipei'), null, '非月首之tag')
        assert.strictEqual(sm.parseMetricsFile(path.join(fd, 'none.csv'), tag, 'Asia/Taipei'), null, '不存在')
        fs.writeFileSync(fp, lines.join('\n').padEnd(8 * 1024 * 1024 + 1, '\n'))
        assert.strictEqual(sm.parseMetricsFile(fp, tag, 'Asia/Taipei'), null, '超過8MiB')
    })

    it('R8 aggregateMetrics: 各欄為根內有值者之最晚一筆; count、timeLastMs; 落在根之結束時刻者屬下一根; 只列有筆之根; 順序不拘', function() {
        //W31: [開始, 結束)內、各欄最晚有值者; 不含根結束以後之資訊
        let T = Date.parse('2024-01-01T00:00:00Z')
        let rs = [
            rec(T, 0),
            rec(T + 5 * 60000, 1, { sumTakerLongShortVolRatio: null }),
            rec(T + 55 * 60000, 2, { countToptraderLongShortRatio: null, sumTakerLongShortVolRatio: undefined }),
            rec(T + H - 1, 3, { sumOpenInterest: null, sumOpenInterestValue: null, countToptraderLongShortRatio: null, sumToptraderLongShortRatio: null, countLongShortRatio: null, sumTakerLongShortVolRatio: null }),
            rec(T + H, 4),
            rec(T + 3 * H + 10 * 60000, 5),
        ]
        let bars = WDwdataBinance().aggregateMetrics(rs, '1hr', { timeZone: 'UTC' })
        assert.deepStrictEqual(bars, [
            {
                time: '2024-01-01T00:00:00',
                timeMs: T,
                count: 4,
                timeLastMs: T + H - 1,
                sumOpenInterest: rs[2].sumOpenInterest,
                sumOpenInterestValue: rs[2].sumOpenInterestValue,
                countToptraderLongShortRatio: rs[1].countToptraderLongShortRatio,
                sumToptraderLongShortRatio: rs[2].sumToptraderLongShortRatio,
                countLongShortRatio: rs[2].countLongShortRatio,
                sumTakerLongShortVolRatio: rs[0].sumTakerLongShortVolRatio,
            },
            { time: '2024-01-01T01:00:00', timeMs: T + H, count: 1, timeLastMs: T + H, ...Object.fromEntries(dm.METRICS_KEYS.map((k) => [k, rs[4][k]])) },
            { time: '2024-01-01T03:00:00', timeMs: T + 3 * H, count: 1, timeLastMs: T + 3 * H + 10 * 60000, ...Object.fromEntries(dm.METRICS_KEYS.map((k) => [k, rs[5][k]])) },
        ])
        //前提: 各欄取自不同之筆(最晚有值者), 取「最後一筆」或「第一筆」者皆不同
        assert.notDeepStrictEqual(bars[0].countToptraderLongShortRatio, rs[2].countToptraderLongShortRatio)
        assert.notDeepStrictEqual(bars[0].sumOpenInterest, rs[0].sumOpenInterest)
        //根內皆無值之欄為null
        let only = WDwdataBinance().aggregateMetrics([rec(T, 9, { countLongShortRatio: null })], '1hr', { timeZone: 'UTC' })
        assert.strictEqual(only[0].countLongShortRatio, null)
        //順序不拘、timeMs為數字字串
        let shuffled = [rs[4], rs[2], rs[0], rs[5], rs[3], rs[1]]
        assert.deepStrictEqual(WDwdataBinance().aggregateMetrics(shuffled, '1hr', { timeZone: 'UTC' }), bars)
        assert.deepStrictEqual(WDwdataBinance().aggregateMetrics(rs.map((v) => ({ ...v, timeMs: String(v.timeMs) })), '1hr', { timeZone: 'UTC' }), bars)
        assert.deepStrictEqual(WDwdataBinance().aggregateMetrics([], '1hr'), [])
        //只取timeMs與數值欄之筆(其他鍵不影響)
        assert.deepStrictEqual(WDwdataBinance().aggregateMetrics(rs.map((v) => ({ ...v, time: 'x', extra: 1 })), '1hr', { timeZone: 'UTC' }), bars)
    })

    it('R9 aggregateMetrics之各根界線與aggregateFunding同一(readBarGrid): 多時區、多週期鍵、取得方式; 台北之1day以台北00:00起訖', function() {
        //W31、W21: 界線之單一判定(同一組 interval、opt 之 saveData 之K線)
        let T = Date.parse('2023-12-25T00:00:00Z')
        let times = []
        for (let k = 0; k < 400; k++) {
            times.push(T + k * 37 * 60000 + (k % 7) * 1000)
        }
        let recs = times.map((t, i) => rec(t, i))
        let frs = times.map((t, i) => ({ timeMs: t, rateText: `0.000${i}` }))
        let combos = [
            ['1hr', { timeZone: 'UTC' }], ['4hr', { timeZone: 'Asia/Taipei' }], ['1day', { timeZone: 'Asia/Taipei' }], ['1day', { timeZone: 'UTC' }],
            ['1day', { timeZone: 'Asia/Taipei', aggregateFrom: 'none' }], ['1day', { timeZone: 'Asia/Taipei', aggregateFrom: '1hr' }], ['1week', { timeZone: 'UTC' }],
            ['1hr', { timeZone: 'Asia/Kolkata' }], ['4hr', { timeZone: 'Asia/Tokyo' }], ['12hr', { timeZone: '+05:30' }], ['15m', { timeZone: 'America/New_York' }],
        ]
        for (let [iv, opt] of combos) {
            let a = WDwdataBinance().aggregateMetrics(recs, iv, opt)
            let b = aggregateFunding(frs, iv, opt)
            assert.deepStrictEqual(a.map((v) => [v.time, v.timeMs, v.count]), b.map((v) => [v.time, v.timeMs, v.count]), `${iv} ${JSON.stringify(opt)}`)
        }
        //台北之1day: 台北00:00(UTC前一日16:00)起訖
        let tpe = WDwdataBinance().aggregateMetrics([rec(Date.parse('2024-01-01T15:59:59Z'), 1), rec(Date.parse('2024-01-01T16:00:00Z'), 2)], '1day', { timeZone: 'Asia/Taipei' })
        assert.deepStrictEqual(tpe.map((v) => [v.time, v.timeMs, v.count]), [['2024-01-01T00:00:00', Date.parse('2023-12-31T16:00:00Z'), 1], ['2024-01-02T00:00:00', Date.parse('2024-01-01T16:00:00Z'), 1]])
        //readBarGrid直接取用: 與aggregateFunding之相位一致
        let g = agf.readBarGrid(opts.getReader('x', { timeZone: 'Asia/Taipei' }), '1day')
        assert.deepStrictEqual([g.timeZone, g.step, g.phase, g.originOf(Date.parse('2024-01-01T16:00:00Z'))], ['Asia/Taipei', DAY, -8 * H, Date.parse('2024-01-01T16:00:00Z')])
        //有日光節約而須合併者拋錯(同K線)
        assert.throws(() => WDwdataBinance().aggregateMetrics(recs, '4hr', { timeZone: 'America/New_York' }), /^Error: invalid opt\.timeZone: must be a fixed-offset time zone/)
    })

    it('R10 aggregateMetrics之引數檢測: records、各筆、timeMs(含重複)、數值欄、interval、opt、timeZone、dayStart、aggregateFrom給了而無效即同步拋固定訊息(不帶值)', function() {
        //W32: 一般參數與決定資料口徑之opt
        let agg = (...a) => WDwdataBinance().aggregateMetrics(...a)
        let ok = rec(0, 1)
        for (let v of [undefined, null, 'x', 7, {}, new Set([ok])]) {
            assert.throws(() => agg(v, '1hr'), msgOf('invalid records: must be an array'))
        }
        let bads = [null, 7, 'x', [ok], new Map(), new Date(0), new (class R {})(), revoked(), () => ok]
        for (let [i, v] of bads.entries()) {
            assert.throws(() => agg([ok, v], '1hr'), msgOf('invalid records[1]: must be an object'), `第${i}案`)
        }
        let bare = Object.assign(Object.create(null), rec(H, 2))
        assert.strictEqual(agg([bare], '1hr', { timeZone: 'UTC' }).length, 1, '原型為null之一般物件合格')
        let hostile = Object.defineProperty({ timeMs: 0 }, 'sumOpenInterest', {
            enumerable: true,
            get() {
                throw new Error('SECRET')
            },
        })
        assert.throws(() => agg([hostile], '1hr'), msgOf('invalid records[0]: must be a readable object'))
        //BN11: timeMs 為毫秒時間戳之整數, 範圍同 wsemi iseint 之 'timestamp'(微秒時間戳等過大之值拒收)
        for (let v of [undefined, null, 1.5, '1.5', '0x10', NaN, Infinity, 2 ** 53, true, {}, 1700000000000000, '1700000000000000', 253402300800000, -62167219200001]) {
            assert.throws(() => agg([{ ...ok, timeMs: v }], '1hr'), msgOf('invalid records[0].timeMs: must be an integer millisecond timestamp from -62167219200000 to 253402300799999'), String(v))
        }
        assert.throws(() => agg([ok, rec(H, 2), rec(0, 3)], '1hr'), msgOf('invalid records[2].timeMs: must be unique'))
        assert.throws(() => agg([ok, { ...rec(5, 3), timeMs: '0' }], '1hr'), msgOf('invalid records[1].timeMs: must be unique'), '數字字串與數值同值')
        for (let k of dm.METRICS_KEYS) {
            for (let v of ['1', NaN, Infinity, -Infinity, true, {}, [], 10n]) {
                assert.throws(() => agg([ok, { ...rec(H, 2), [k]: v }], '1hr'), msgOf(`invalid records[1].${k}: must be a finite number or null`), `${k} ${typeof v}`)
            }
        }
        for (let v of [undefined, '1h', 'constructor', 7]) {
            assert.throws(() => agg([ok], v), /^Error: invalid interval: must be one of 1m, 3m, /)
        }
        assert.throws(() => agg([ok], '1hr', 'UTC'), msgOf('invalid opt: must be a readable object'))
        assert.throws(() => agg([ok], '1hr', revoked()), msgOf('invalid opt: must be a readable object'))
        assert.throws(() => agg([ok], '1hr', { timeZone: 8 }), msgOf('invalid opt.timeZone: must be a non-empty string'))
        let mDay = msgOf('invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z')
        for (let v of ['2024-13-01', '0000-01-01', '0099-12-31', '0075-01-01', '0100-01-01', '1969-12-31']) {
            assert.throws(() => agg([ok], '1hr', { dayStart: v, timeZone: 'UTC' }), mDay, v)
        }
        assert.throws(() => agg([ok], '1hr', { dayStart: '1970-01-01' }), mDay, '台北之1970-01-01T00:00早於下限')
        assert.strictEqual(agg([ok], '1hr', { dayStart: '1970-01-01', timeZone: 'UTC' }).length, 1, '下限照用')
        assert.throws(() => agg([ok], '1hr', { aggregateFrom: 'x' }), /^Error: invalid opt\.aggregateFrom: must be one of auto, none, /)
        //檢測之順序: opt之選項先於records(同aggregateFunding)
        assert.throws(() => agg('x', '1hr', { timeZone: 8 }), msgOf('invalid opt.timeZone: must be a non-empty string'))
    })

    it('R11 downloadMetrics、saveMetrics、syncMetrics、readMetrics之引數: 一般參數、opt、資料口徑與寫入目標之opt無效即拒(非同步者reject), 不連網、不建夾', async function() {
        //W32: 一般參數(endpoint、symbol為組成網址之一段、timeStart、timeEnd)與V4、§11; 先於任何副作用
        let wdd = WDwdataBinance()
        let ep = 'http://127.0.0.1:9/m'
        let fdData = path.join(fdRoot, 'r11')
        let SEG = (k) => `invalid ${k}: must be a single file or folder name (no path separators, not '.' or '..', no control characters or <>:"|?*, no trailing dot or space, not a Windows reserved device name)`
        let n0 = fetchCalls
        let dl = (...a) => wdd.downloadMetrics(...a)
        let rej = async (p, m, tag) => assert.rejects(p, msgOf(m), tag)
        await rej(dl('ftp://h/m', 'BTCUSDT', '2024-01-01T00:00:00', '2024-01-01T00:00:00'), 'invalid endpoint: must be an http or https URL')
        await rej(dl('not a url', 'BTCUSDT', '2024-01-01T00:00:00', '2024-01-01T00:00:00'), 'invalid endpoint: must be an http or https URL')
        for (let v of [undefined, '', 7]) {
            await rej(dl(ep, v, '2024-01-01T00:00:00', '2024-01-01T00:00:00'), 'invalid symbol: must be a non-empty string', String(v))
        }
        for (let v of ['a/b', '..', 'a\\b', 'CON', 'a?b', 'BTC.']) {
            await rej(dl(ep, v, '2024-01-01T00:00:00', '2024-01-01T00:00:00'), SEG('symbol'), v)
        }
        await rej(dl(ep, 'a\0b', '2024-01-01T00:00:00', '2024-01-01T00:00:00'), 'invalid symbol: must not contain a NUL character')
        let mT = (n) => `invalid ${n}: must be a time string YYYY-MM-DDTHH:mm:ss not earlier than 1970-01-01T00:00:00Z`
        for (let v of ['2024-01-01', '2024-02-30T00:00:00', '0099-12-31T23:59:59', '0075-06-15T00:00:00', '1969-12-31T23:59:59', 1704067200000]) {
            await rej(dl(ep, 'BTCUSDT', v, '2024-01-01T00:00:00'), mT('timeStart'), String(v))
            await rej(dl(ep, 'BTCUSDT', '2024-01-01T00:00:00', v), mT('timeEnd'), String(v))
        }
        //只有換算判定擋得到(台北、+08:00之1970-01-01T00:00為負值)與只有文字判定擋得到(西偏之1969-12-31T23:00為正值)
        for (let [v, opt] of [['1970-01-01T00:00:00', undefined], ['1970-01-01T00:00:00', { timeZone: '+08:00' }], ['1969-12-31T23:00:00', { timeZone: 'Etc/GMT+5' }]]) {
            await rej(dl(ep, 'BTCUSDT', v, '2024-01-01T00:00:00', opt), mT('timeStart'), v)
            await rej(dl(ep, 'BTCUSDT', '2024-01-01T00:00:00', v, opt), mT('timeEnd'), v)
        }
        await rej(dl(ep, 'BTCUSDT', '2024-01-02T00:00:00', '2024-01-01T23:59:59'), 'invalid timeEnd: must not be earlier than timeStart')
        await rej(dl(ep, 'BTCUSDT', '2024-01-01T00:00:00', '2024-01-01T00:00:00', [1]), 'invalid opt: must be a readable object')
        await rej(dl(ep, 'BTCUSDT', '2024-01-01T00:00:00', '2024-01-01T00:00:00', { proxy: false }), 'invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY')
        await rej(dl(ep, 'BTCUSDT', '2024-01-01T00:00:00', '2024-01-01T00:00:00', { timeZone: 'No/Zone' }), 'invalid opt.timeZone: must be an IANA time zone name on this runtime, e.g. \'Etc/GMT-8\'')
        assert.doesNotThrow(() => dl(7).catch(() => {}), 'async: 不得同步拋')
        //saveMetrics(reject)、syncMetrics(同步throw)
        let sv = (o, s = 'BTCUSDT', nm = 'BTC') => wdd.saveMetrics(nm, 'metrics', ep, s, { fdData, ...o })
        let sy = (o, s = 'BTCUSDT', nm = 'BTC') => wdd.syncMetrics(nm, 'metrics', ep, s, { fdData, ...o })
        let cases = [
            [{ dayStart: '2024-1-1' }, 'invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z'],
            [{ dayStart: '0099-12-31' }, 'invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z'],
            [{ dayStart: '1969-12-31', timeZone: 'UTC' }, 'invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z'],
            [{ dayStart: '1970-01-01' }, 'invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z'],
            [{ timeZone: '' }, 'invalid opt.timeZone: must be a non-empty string'],
            [{ fdData: '' }, 'invalid opt.fdData: must be a non-empty string'],
            [{ fdData: 7 }, 'invalid opt.fdData: must be a non-empty string'],
            [{ fdData: 'a\0b' }, 'invalid opt.fdData: must not contain a NUL character'],
            [{ proxy: 'x' }, 'invalid opt.proxy: not supported, use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY'],
        ]
        for (let [o, m] of cases) {
            await rej(sv(o), m, `saveMetrics ${JSON.stringify(o)}`)
            assert.throws(() => sy(o), msgOf(m), `syncMetrics ${JSON.stringify(o)}`)
        }
        await rej(sv({}, 'a/b'), SEG('symbol'))
        assert.throws(() => sy({}, 'a/b'), msgOf(SEG('symbol')))
        await rej(sv({}, 'BTCUSDT', '..'), SEG('name'))
        assert.throws(() => sy({}, 'BTCUSDT', '..'), msgOf(SEG('name')))
        assert.throws(() => wdd.syncMetrics('BTC', 'metrics', 'ftp://x', 'BTCUSDT'), msgOf('invalid endpoint: must be an http or https URL'))
        assert.throws(() => wdd.syncMetrics('BTC', 'metrics', ep, 'BTCUSDT', 'opt'), msgOf('invalid opt: must be a readable object'))
        //readMetrics(同步throw)
        assert.throws(() => wdd.readMetrics('', 'BTC', 'metrics'), msgOf('invalid fdData: must be a non-empty string'))
        assert.throws(() => wdd.readMetrics(fdData, 'BTC', 'a/b'), msgOf(SEG('type')))
        assert.throws(() => wdd.readMetrics(fdData, 'BTC', 'metrics', { timeZone: 7 }), msgOf('invalid opt.timeZone: must be a non-empty string'))
        assert.throws(() => wdd.readMetrics(fdData, 'BTC', 'metrics', []), msgOf('invalid opt: must be a readable object'))
        assert.deepStrictEqual(wdd.readMetrics(fdData, 'BTC', 'metrics'), [], '資料夾不存在')
        //零副作用
        assert.strictEqual(fetchCalls, n0, '不連網')
        assert.strictEqual(fs.existsSync(fdData), false, '不建夾')
    })

    it('R12 WDwdataBinance()另掛metrics之五個函數', function() {
        //W30
        let wdd = WDwdataBinance()
        for (let k of ['downloadMetrics', 'saveMetrics', 'syncMetrics', 'readMetrics', 'aggregateMetrics']) {
            assert.strictEqual(typeof wdd[k], 'function', k)
        }
        assert.strictEqual(wdd.readMetrics, sm.readMetrics)
        assert.strictEqual(wdd.downloadMetrics, dm.default)
        assert.strictEqual(wdd.saveMetrics, sm.default)
        assert.deepStrictEqual(dm.METRICS_KEYS, ['sumOpenInterest', 'sumOpenInterestValue', 'countToptraderLongShortRatio', 'sumToptraderLongShortRatio', 'countLongShortRatio', 'sumTakerLongShortVolRatio'])
        assert.strictEqual(sm.METRICS_FOLDER, 'metrics')
    })

})
