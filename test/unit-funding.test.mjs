import assert from 'assert'
import fs from 'fs'
import path from 'path'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { classifyResult, isKlineData } from '../src/requestKlines.mjs'
import downloadFunding, { isFundingRow, isFundingData, toFundingRecord } from '../src/downloadFunding.mjs'
import { readRunOpts as readRunOptsRd } from '../src/fundingCommon.mjs'
import * as opts from '../src/opts.mjs'
import saveFunding, { FUNDING_FOLDER, monthTagOf, monthBounds, formatFundingLine, parseFundingFile, listMonthTags, readFunding } from '../src/saveFunding.mjs'
import syncFunding from '../src/syncFunding.mjs'
import aggregateFunding from '../src/aggregateFunding.mjs'
import WDwdataBinance from '../src/WDwdataBinance.mjs'


//規格: sgud/rule/rulebook.md W17(回應之形狀與K線之分類不變)、W18(頻率與選項)、W19(月檔之格式與檢查)、W20(readFunding、掛出)、W21(依週期彙整)、W22(參數檢測)

let fdRoot = path.resolve('./test/_tmp/unit-funding')

let H = 3600 * 1000
let T0 = Date.parse('2020-01-01T00:00:00Z')

//row, 合成之一筆(各欄逐筆相異)
let row = (i, extra = {}) => ({
    symbol: 'TESTUSDT',
    fundingTime: T0 + i * 8 * H + (i * 7) % 13,
    fundingRate: `${i % 3 === 0 ? '-' : ''}0.${String(10000 + 137 * i).padStart(8, '0')}`,
    markPrice: i < 2 ? '' : `${7000 + i}.${String((i * 7919) % 100000000).padStart(8, '0')}`,
    rateType: 'Regular',
    ...extra,
})

//isoIn, 不經dayjs之時間字串(固定偏移, 分鐘): 供對照
let isoIn = (ms, offMin) => new Date(ms + offMin * 60000).toISOString().slice(0, 19)

//getReader, 經命名空間取得(修前版無此匯出時只使用到之案失敗, 不致整檔載入失敗)
let getReader = (...a) => opts.getReader(...a)

//readRunOpts, 以opt呼叫: 同各資金費率函數, 於入口以getReader取讀取函數後讀執行參數
let readRunOpts = (fn, opt) => readRunOptsRd(fn, getReader(fn, opt))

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


describe('unit-funding', function() {

    before(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
    })

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    it('U1 isFundingRow 與 isFundingData: 各筆之欄位、時刻不遞減且同時刻之費率種類相異、在請求起訖內、筆數不超過limit; 早期之空標記價格與未給之費率種類合格', function() {
        //W17: 2xx 之回應須為物件之陣列, 各筆欄位合格、fundingTime 不遞減(同一時刻之rateType相異)且在 [startTime, endTime] 內, 否則為不合格之回應
        assert.strictEqual(isFundingRow(row(0)), true)
        assert.strictEqual(isFundingRow(row(5, { markPrice: undefined, rateType: undefined })), true)
        assert.strictEqual(isFundingRow(row(5, { markPrice: null, rateType: null })), true)
        assert.strictEqual(isFundingRow(row(5, { rateType: '' })), true)
        assert.strictEqual(isFundingRow(row(5, { rateType: 'Special' })), true)
        let bad = [
            ['陣列', [1, '0.1']],
            ['null', null],
            ['字串', 'x'],
            ['fundingTime 字串', row(3, { fundingTime: String(T0) })],
            ['fundingTime 小數', row(3, { fundingTime: T0 + 0.5 })],
            ['fundingTime 負', row(3, { fundingTime: -1 })],
            ['fundingRate 數值', row(3, { fundingRate: 0.0001 })],
            ['fundingRate 指數寫法', row(3, { fundingRate: '1e-8' })],
            ['fundingRate 空字串', row(3, { fundingRate: '' })],
            ['markPrice 非數字', row(3, { markPrice: 'x' })],
            ['markPrice 數值', row(3, { markPrice: 7000.5 })],
            ['rateType 含逗號', row(3, { rateType: 'Re,gular' })],
            ['rateType 數值', row(3, { rateType: 1 })],
        ]
        for (let [k, v] of bad) {
            assert.strictEqual(isFundingRow(v), false, k)
        }
        let rs = [row(0), row(1), row(2), row(3)]
        let p = { startTime: rs[0].fundingTime, endTime: rs[3].fundingTime, limit: 4 }
        assert.strictEqual(isFundingData(rs, p), true)
        assert.strictEqual(isFundingData([], p), true)
        assert.strictEqual(isFundingData({ status: 'ERROR', code: '99099990' }, p), false)
        assert.strictEqual(isFundingData(rs, { ...p, limit: 3 }), false, '筆數超過limit')
        assert.strictEqual(isFundingData([rs[0], rs[2], rs[1], rs[3]], p), false, '遞減')
        assert.strictEqual(isFundingData([rs[0], rs[1], rs[1], rs[3]], p), false, '同時刻同費率種類兩筆')
        assert.strictEqual(isFundingData(rs, { ...p, startTime: rs[0].fundingTime + 1 }), false, '早於startTime')
        assert.strictEqual(isFundingData(rs, { ...p, endTime: rs[3].fundingTime - 1 }), false, '晚於endTime')
        assert.strictEqual(isFundingData([rs[0], [1, 2]], p), false, '含非物件之列')
        //恰在起訖上者合格(含端點)
        assert.strictEqual(isFundingData([rs[0]], { startTime: rs[0].fundingTime, endTime: rs[0].fundingTime, limit: 2 }), true)
        //同一時刻之一般與特別資金費率各一筆合格; 其後再出現同種類(不同時刻)合格
        let sp = row(1, { rateType: 'Special', fundingRate: '-0.00099999' })
        assert.strictEqual(isFundingData([rs[0], rs[1], sp, rs[2]], { ...p, limit: 5 }), true, '同時刻一般與特別')
        assert.strictEqual(isFundingData([rs[1], sp, { ...rs[1] }], { ...p, limit: 5 }), false, '同時刻第二個一般')
        assert.strictEqual(isFundingData([rs[1], sp, { ...sp }], { ...p, limit: 5 }), false, '同時刻第二個特別')
        assert.strictEqual(isFundingData([sp, { ...rs[1], rateType: undefined }], { ...p, limit: 5 }), true, '同時刻之未給種類與Special相異')
        assert.strictEqual(isFundingData([{ ...rs[1], rateType: null }, { ...rs[1], rateType: '' }], { ...p, limit: 5 }), false, '未給、null與空字串為同一種類')
    })

    it('U2 classifyResult: 未給判定函數時仍為K線之形狀(物件之陣列為不合格); 給資金費率之判定時K線之形狀為不合格', function() {
        //W17: K線之分類不變; 資金費率端點以其形狀判定
        let res = (status, data) => ({ response: { status, data, headers: new Headers() }, err: null, aborted: false })
        let p = { startTime: 0, endTime: T0 * 2, limit: 1000 }
        let fundingBody = [row(0), row(1)]
        let klineBody = [[T0, '1', '2', '0', '1', '3', T0 + 1, '4', 5, '6', '7', '0']]
        assert.strictEqual(classifyResult(res(200, fundingBody)).kind, 'invalidResponse')
        assert.strictEqual(classifyResult(res(200, klineBody)).kind, 'ok')
        assert.strictEqual(classifyResult(res(200, fundingBody), (d) => isFundingData(d, p)).kind, 'ok')
        assert.strictEqual(classifyResult(res(200, klineBody), (d) => isFundingData(d, p)).kind, 'invalidResponse')
        assert.deepStrictEqual(classifyResult(res(200, []), (d) => isFundingData(d, p)), { kind: 'ok', httpStatus: 200, code: null, retryAfter: null, retry: false })
        assert.deepStrictEqual(classifyResult(res(200, { status: 'ERROR' }), (d) => isFundingData(d, p)), { kind: 'invalidResponse', httpStatus: 200, code: null, retryAfter: null, retry: true })
        //非2xx之分類與判定函數無關
        assert.strictEqual(classifyResult(res(500, fundingBody), () => true).kind, 'httpError')
        assert.strictEqual(classifyResult(res(429, {}), () => true).kind, 'rateLimited')
        //isKlineData: 陣列且各列皆合格(空陣列合格; 各欄之判定見 api-downloadDataRows)
        let good = klineBody[0]
        for (let c of [[], [good], [good, good]]) {
            assert.strictEqual(isKlineData(c), true, JSON.stringify(c))
        }
        for (let c of [[[]], [[1]], [[1], 2], [{}], {}, null, 'x', [null], [[1], [2, 3]], [[1], {}], [good, []], [[], good], [good, null]]) {
            assert.strictEqual(isKlineData(c), false, JSON.stringify(c))
        }
    })

    it('U3 執行參數: 預設; undefined與null用預設; 給了而無效改用預設(各鍵獨立, 不拋); 數字字串轉數值; netFailTimes不適用', function() {
        //W18、W22: 執行參數給了而無效改用預設(輸入檢測規格K3), 數字字串轉數值(K4、K7)
        let def = { fo: { retryTimes: 3, timeRetry: 1000, timeRetryMax: 60000, timeRequest: 30000 }, fu: { limit: 1000, timeRequestGap: 3500 }, useShowLog: false, timeSyncInterval: undefined }
        assert.deepStrictEqual(readRunOpts('t', {}), def)
        assert.deepStrictEqual(readRunOpts('t', { retryTimes: null, timeRetry: undefined, limit: null, timeRequestGap: undefined, useShowLog: null }), def)
        assert.deepStrictEqual(readRunOpts('syncFunding', {}), { ...def, timeSyncInterval: 60000 })
        let ok = { retryTimes: '0', timeRetry: ' 7 ', timeRetryMax: 8, timeRequest: 1, limit: 2, timeRequestGap: '7e2', useShowLog: true, timeSyncInterval: '2147483647', netFailTimes: 'x' }
        let exp = { fo: { retryTimes: 0, timeRetry: 7, timeRetryMax: 8, timeRequest: 1 }, fu: { limit: 2, timeRequestGap: 700 }, useShowLog: true, timeSyncInterval: 2147483647 }
        assert.deepStrictEqual(readRunOpts('syncFunding', ok), exp)
        assert.deepStrictEqual(readRunOpts('t', { limit: 1000, timeRequestGap: 0 }).fu, { limit: 1000, timeRequestGap: 0 })
        assert.deepStrictEqual(readRunOpts('t', { timeRequestGap: -0 }).fu.timeRequestGap, 0)
        assert.ok(Object.is(readRunOpts('t', { timeRequestGap: -0 }).fu.timeRequestGap, 0), '-0以0計')
        let bad = [
            ['limit', 0], ['limit', 1], ['limit', 1001], ['limit', -1], ['limit', 2.5], ['limit', '0x10'], ['limit', ''], ['limit', true], ['limit', NaN], ['limit', Infinity], ['limit', [5]], ['limit', new Number(5)], //eslint-disable-line no-new-wrappers
            ['timeRequestGap', -1], ['timeRequestGap', 2147483648], ['timeRequestGap', 'abc'], ['timeRequestGap', {}], ['timeRequestGap', 0.5],
            ['retryTimes', -1], ['retryTimes', 4294967296], ['timeRetry', -1], ['timeRetryMax', 2147483648], ['timeRequest', 0],
            ['useShowLog', 'true'], ['useShowLog', 1], ['useShowLog', new Boolean(true)], //eslint-disable-line no-new-wrappers
            ['timeSyncInterval', 0], ['timeSyncInterval', -1], ['timeSyncInterval', 2147483648], ['timeSyncInterval', '3000000000'], ['timeSyncInterval', 1.5],
        ]
        for (let [k, v] of bad) {
            let r = null
            assert.doesNotThrow(() => {
                r = readRunOpts('syncFunding', { ...ok, [k]: v })
            }, `${k}`)
            let e = { fo: { ...exp.fo }, fu: { ...exp.fu }, useShowLog: true, timeSyncInterval: exp.timeSyncInterval }
            if (k in e.fo) {
                e.fo[k] = def.fo[k]
            }
            else if (k in e.fu) {
                e.fu[k] = def.fu[k]
            }
            else if (k === 'useShowLog') {
                e.useShowLog = false
            }
            else {
                e.timeSyncInterval = 60000
            }
            assert.deepStrictEqual(r, e, `${k} ${String(v)}`)
        }
        //讀取拋錯之鍵視為未給
        let g = {}
        Object.defineProperty(g, 'limit', {
            enumerable: true,
            get() {
                throw new Error('x')
            },
        })
        assert.strictEqual(readRunOpts('t', g).fu.limit, 1000)
    })

    it('U3b opt.debug: 改用預設時經opt.funLog(或console.warn)警告, 只含函數名、鍵名、種類與預設(不含傳入之值); debug非true不警告', function() {
        //W22: 輸入檢測規格K3之opt.debug、K9
        getOptReader.resetWarned()
        let msgs = []
        let funLog = (m) => msgs.push(m)
        let bad = { limit: 'SECRET-A', timeRequestGap: 'SECRET-B', retryTimes: 'SECRET-C', useShowLog: 'SECRET-D' }
        readRunOpts('downloadFunding', { ...bad, funLog })
        readRunOpts('downloadFunding', { ...bad, funLog, debug: 'true' })
        assert.deepStrictEqual(msgs, [])
        readRunOpts('downloadFunding', { ...bad, funLog, debug: true })
        assert.deepStrictEqual(msgs, [
            '[w-dwdata-binance downloadFunding] invalid opt.retryTimes: must be an integer from 0 to 4294967295, using default 3',
            '[w-dwdata-binance downloadFunding] invalid opt.limit: must be an integer from 2 to 1000, using default 1000',
            '[w-dwdata-binance downloadFunding] invalid opt.timeRequestGap: must be an integer from 0 to 2147483647, using default 3500',
            '[w-dwdata-binance downloadFunding] invalid opt.useShowLog: must be a boolean, using default false',
        ])
        msgs = []
        getOptReader.resetWarned()
        readRunOpts('syncFunding', { timeSyncInterval: 3000000000, timeRequest: 0, timeRetry: -1, timeRetryMax: -1, funLog, debug: true })
        assert.deepStrictEqual(msgs, [
            '[w-dwdata-binance syncFunding] invalid opt.timeRetry: must be an integer from 0 to 2147483647, using default 1000',
            '[w-dwdata-binance syncFunding] invalid opt.timeRetryMax: must be an integer from 0 to 2147483647, using default 60000',
            '[w-dwdata-binance syncFunding] invalid opt.timeRequest: must be an integer from 1 to 2147483647, using default 30000',
            '[w-dwdata-binance syncFunding] invalid opt.timeSyncInterval: must be an integer from 1 to 2147483647, using default 60000',
        ])
        //未給funLog時用console.warn
        getOptReader.resetWarned()
        let w = console.warn
        let seen = []
        console.warn = (...a) => seen.push(a.join(' '))
        try {
            readRunOpts('saveFunding', { limit: 'SECRET-E', debug: true })
        }
        finally {
            console.warn = w
        }
        assert.deepStrictEqual(seen, ['[w-dwdata-binance saveFunding] invalid opt.limit: must be an integer from 2 to 1000, using default 1000'])
        getOptReader.resetWarned()
    })

    it('U3c getReader: undefined與null視為未給; 一般物件(含無原型、帶偽Symbol.toStringTag)取其自有屬性; 其餘(陣列、字串、數值、布林、函數、Map、類別實例、已撤銷之Proxy)拋invalid opt(同wsemi rd.strict之訊息)', function() {
        //W22、W25: 輸入檢測規格V4(opt須為一般物件, 只讀自有屬性; 讀嚴格鍵之函數拒非一般物件之opt)
        assert.strictEqual(getReader('t', undefined).opt, 'absent')
        assert.strictEqual(getReader('t', null).opt, 'absent')
        assert.strictEqual(getReader('t', { a: 1 })('a', 0, () => true), 1)
        let n = Object.create(null)
        n.a = 2
        assert.strictEqual(getReader('t', n)('a', 0, () => true), 2)
        assert.strictEqual(getReader('t', { a: 3, [Symbol.toStringTag]: 'Array' })('a', 0, () => true), 3)
        //依原型判定(wsemi isPlainObj): arguments物件之原型為Object.prototype, 為一般物件(1.0.82之lodash isPlainObject拒之)
        let args = (function() {
            return arguments
        })(4)
        assert.strictEqual(getReader('t', args).opt, 'object')
        //繼承之鍵不讀(只讀自有屬性)
        Object.prototype.limit = 7 //eslint-disable-line no-extend-native
        try {
            assert.strictEqual(readRunOpts('t', {}).fu.limit, 1000)
        }
        finally {
            delete Object.prototype.limit
        }
        class A {}
        let bad = [[], ['x'], '', 'opt', 0, 5, true, false, () => {}, new Map(), new A(), new Date(), revoked()]
        for (let i = 0; i < bad.length; i++) {
            assert.throws(() => getReader('t', bad[i]), msgOf('invalid opt: must be a readable object'), `第${i}個`)
            //與wsemi之rd.strict對同一opt所拋之訊息逐字相同(訊息之單一來源)
            let ws = ''
            try {
                getOptReader('t', bad[i]).strict('k', 0, () => true, 'x')
            }
            catch (err) {
                ws = err.message
            }
            assert.ok(ws === 'invalid opt: must be a readable object', `wsemi第${i}個`)
        }
    })

    it('U4 toFundingRecord 與 formatFundingLine: 時間字串依時區(毫秒捨去)、費率與標記價格之數值與原字串、空標記價格為null、未給費率種類為null', function() {
        //W17: 回傳之各筆; W19: 月檔之一列為「時間字串, 毫秒, 費率, 標記價格, 費率種類」(原字串)
        let v = row(4)
        assert.deepStrictEqual(toFundingRecord(v, 'Asia/Taipei'), {
            time: isoIn(v.fundingTime, 480),
            timeMs: v.fundingTime,
            rate: Number(v.fundingRate),
            rateText: v.fundingRate,
            markPrice: Number(v.markPrice),
            rateType: 'Regular',
        })
        let v0 = row(0, { rateType: undefined })
        assert.deepStrictEqual(toFundingRecord(v0, 'UTC'), { time: isoIn(v0.fundingTime, 0), timeMs: v0.fundingTime, rate: Number(v0.fundingRate), rateText: v0.fundingRate, markPrice: null, rateType: null })
        assert.strictEqual(formatFundingLine(v, 'Asia/Taipei'), `${isoIn(v.fundingTime, 480)}, ${v.fundingTime}, ${v.fundingRate}, ${v.markPrice}, Regular`)
        assert.strictEqual(formatFundingLine(v0, 'UTC'), `${isoIn(v0.fundingTime, 0)}, ${v0.fundingTime}, ${v0.fundingRate}, , `)
        //時刻晚於整點者, 時間字串為該秒
        let v1 = row(1)
        assert.ok(v1.fundingTime % 1000 > 0, '前提: 合成之時刻晚於整秒')
        assert.strictEqual(toFundingRecord(v1, 'UTC').time, isoIn(v1.fundingTime, 0))
    })

    it('U5 monthTagOf 與 monthBounds: 依時區之該月1日00:00(台北之月首為UTC前一日16:00)、12月跨年、固定偏移字串、有日光節約之時區', function() {
        //W19: 每月一檔, 月之起訖依 timeZone
        let feb1Tpe = Date.parse('2020-01-31T16:00:00Z')
        assert.strictEqual(monthTagOf(feb1Tpe - 1, 'Asia/Taipei'), '20200101000000')
        assert.strictEqual(monthTagOf(feb1Tpe, 'Asia/Taipei'), '20200201000000')
        assert.strictEqual(monthTagOf(feb1Tpe, 'UTC'), '20200101000000')
        assert.deepStrictEqual(monthBounds('20200201000000', 'Asia/Taipei'), { startMs: feb1Tpe, endMs: Date.parse('2020-02-29T16:00:00Z') })
        assert.deepStrictEqual(monthBounds('20201201000000', 'UTC'), { startMs: Date.parse('2020-12-01T00:00:00Z'), endMs: Date.parse('2021-01-01T00:00:00Z') })
        assert.deepStrictEqual(monthBounds('20200201000000', '+05:30'), { startMs: Date.parse('2020-01-31T18:30:00Z'), endMs: Date.parse('2020-02-29T18:30:00Z') })
        //America/New_York: 3月首為 -05:00, 4月首為 -04:00
        assert.deepStrictEqual(monthBounds('20200301000000', 'America/New_York'), { startMs: Date.parse('2020-03-01T05:00:00Z'), endMs: Date.parse('2020-04-01T04:00:00Z') })
        assert.strictEqual(monthTagOf(Date.parse('2020-04-01T03:59:59.999Z'), 'America/New_York'), '20200301000000')
        assert.strictEqual(monthTagOf(Date.parse('2020-04-01T04:00:00Z'), 'America/New_York'), '20200401000000')
    })

    it('U6 parseFundingFile: 合格之月檔(含CRLF、檔尾換行、同時刻之一般與特別); 欄數、毫秒、費率、標記價格、費率種類、遞減、同時刻同種類、月之起訖(含端點)、首末之時間字串、檔名、空檔、過大者皆不合格', function() {
        //W19: 月檔之檢查, 不合格者回傳 null
        let fd = path.join(fdRoot, 'u6')
        fs.mkdirSync(fd, { recursive: true })
        let tz = 'Asia/Taipei'
        let tag = '20200101000000'
        let rs = [row(0), row(1), row(2), row(3), row(4)]
        let lines = rs.map((v) => formatFundingLine(v, tz))
        let put = (name, text) => {
            let fp = path.join(fd, name)
            fs.writeFileSync(fp, text, 'utf8')
            return fp
        }
        let p = parseFundingFile(put(`${tag}.csv`, lines.join('\n')), tag, tz)
        assert.deepStrictEqual(p.lines, lines)
        assert.deepStrictEqual(p.rows.map((v) => v.timeMs), rs.map((v) => v.fundingTime))
        assert.deepStrictEqual(p.rows.map((v) => [v.rateText, v.markText, v.rateType]), rs.map((v) => [v.fundingRate, v.markPrice, v.rateType]))
        assert.deepStrictEqual(parseFundingFile(put(`${tag}.csv`, `${lines.join('\r\n')}\r\n`), tag, tz).lines, lines, 'CRLF與檔尾換行')
        let ok = (text) => parseFundingFile(put(`${tag}.csv`, text), tag, tz) !== null
        let swap = (i, f) => lines.map((l, j) => (j === i ? f(l) : l)).join('\n')
        let sp = formatFundingLine(row(2, { rateType: 'Special', fundingRate: '-0.00099999' }), tz)
        assert.strictEqual(ok([lines[1], lines[2], sp, lines[3]].join('\n')), true, '同時刻之一般與特別')
        assert.strictEqual(ok([lines[1], sp, lines[2], lines[3]].join('\n')), true, '同時刻之順序不拘')
        let bad = [
            ['空檔', ''],
            ['只有換行', '\n'],
            ['欄數少', swap(2, (l) => l.split(', ').slice(0, 4).join(', '))],
            ['欄數多', swap(2, (l) => `${l}, x`)],
            ['毫秒非整數', swap(2, (l) => l.replace(`, ${rs[2].fundingTime},`, `, ${rs[2].fundingTime}.5,`))],
            ['費率非數字', swap(2, (l) => l.replace(rs[2].fundingRate, 'abc'))],
            ['標記價格非數字', swap(2, (l) => l.replace(rs[2].markPrice, '7x'))],
            ['費率種類非字母', swap(2, (l) => l.replace('Regular', 'Reg1'))],
            ['時間字串格式', swap(2, (l) => l.replace('T', ' '))],
            ['遞減', [lines[0], lines[2], lines[1], lines[3]].join('\n')],
            ['同毫秒同種類兩列', [lines[0], lines[1], lines[1]].join('\n')],
            ['同毫秒隔著特別之同種類', [lines[2], sp, lines[2]].join('\n')],
            ['首列時間字串與毫秒不符', swap(0, (l) => l.replace(isoIn(rs[0].fundingTime, 480), isoIn(rs[0].fundingTime, 0)))],
            ['末列時間字串與毫秒不符', swap(4, (l) => l.replace(isoIn(rs[4].fundingTime, 480), isoIn(rs[4].fundingTime + 1000, 480)))],
        ]
        for (let [k, text] of bad) {
            assert.strictEqual(ok(text), false, k)
        }
        //月之起訖: 恰為月首者合格, 恰為次月月首者不合格(終點不含)
        let start = monthBounds(tag, tz).startMs
        let end = monthBounds(tag, tz).endMs
        let at = (ms, i) => formatFundingLine(row(i, { fundingTime: ms }), tz)
        assert.strictEqual(ok([at(start, 0), at(start + H, 1)].join('\n')), true, '月首')
        assert.strictEqual(ok([at(start - 1, 0), at(start + H, 1)].join('\n')), false, '早於月首')
        assert.strictEqual(ok([at(end - 2 * H, 0), at(end - 1, 1)].join('\n')), true, '次月月首前1毫秒')
        assert.strictEqual(ok([at(end - 2 * H, 0), at(end, 1)].join('\n')), false, '次月月首')
        //時區不同者(以UTC寫、以台北讀)不合格
        assert.strictEqual(parseFundingFile(put(`${tag}.csv`, [row(3), row(4)].map((v) => formatFundingLine(v, 'UTC')).join('\n')), tag, tz), null)
        //檔名非月首、月份不存在、不存在、資料夾、過大
        assert.strictEqual(parseFundingFile(put('20200102000000.csv', lines.join('\n')), '20200102000000', tz), null)
        let t13 = Date.parse('2021-01-05T00:00:00Z')
        assert.strictEqual(parseFundingFile(put('20201301000000.csv', formatFundingLine(row(0, { fundingTime: t13 }), tz)), '20201301000000', tz), null, '13月')
        assert.strictEqual(parseFundingFile(path.join(fd, '20200301000000.csv'), '20200301000000', tz), null)
        fs.mkdirSync(path.join(fd, '20200401000000.csv'), { recursive: true })
        assert.strictEqual(parseFundingFile(path.join(fd, '20200401000000.csv'), '20200401000000', tz), null, '資料夾')
        //過大: 每10秒一列之合格內容(約16MB)不讀; 同內容截為8MiB以內者合格(證明不合格係因大小)
        let many = []
        for (let ms = start; ms < end; ms += 10000) {
            many.push(`${isoIn(ms, 480)}, ${ms}, 0.00010000, , Regular`)
        }
        let big = put(`${tag}.csv`, many.join('\n'))
        assert.ok(fs.statSync(big).size > 8 * 1024 * 1024, '前提: 超過8MiB')
        //實際值為大物件, 以固定訊息斷言(失敗時不令mocha展開數十萬列)
        assert.ok(parseFundingFile(big, tag, tz) === null, '超過8MiB之月檔應不合格')
        assert.ok(parseFundingFile(put(`${tag}.csv`, many.slice(0, 100000).join('\n')), tag, tz) !== null, '8MiB以內之同內容應合格')
    })

    it('U7 readFunding: 資料夾不存在為空陣列; 依月遞增讀出各筆(空標記價格與空費率種類為null); 只讀月檔之檔名; 任一月檔不合格即拋(訊息含檔名); 掛於WDwdataBinance()', function() {
        //W20: readFunding 不連網、不寫檔, 不合格即拋
        let tz = 'Asia/Taipei'
        assert.deepStrictEqual(readFunding(fdRoot, 'NONE', 'funding', { timeZone: tz }), [])
        let fd = path.join(fdRoot, 'BTC', 'funding', FUNDING_FOLDER)
        fs.mkdirSync(fd, { recursive: true })
        //一月(台北)3筆、二月2筆; 二月之第一筆之費率種類為空
        let jan = [row(0), row(1), row(2)]
        let febStart = Date.parse('2020-01-31T16:00:00Z')
        let feb = [row(91, { fundingTime: febStart + 5, rateType: '' }), row(92, { fundingTime: febStart + 8 * H + 3 })]
        fs.writeFileSync(path.join(fd, '20200201000000.csv'), feb.map((v) => formatFundingLine(v, tz)).join('\n'), 'utf8')
        fs.writeFileSync(path.join(fd, '20200101000000.csv'), jan.map((v) => formatFundingLine(v, tz)).join('\n'), 'utf8')
        //非月檔之檔名(暫存檔、紀錄檔、其他CSV)不讀
        fs.writeFileSync(path.join(fd, '20200301000000.csv.123.tmp'), 'garbage', 'utf8')
        fs.writeFileSync(path.join(fd, '_gaps.json'), 'garbage', 'utf8')
        fs.writeFileSync(path.join(fd, 'x.csv'), 'garbage', 'utf8')
        fs.writeFileSync(path.join(fd, '20200001000000.csv'), 'garbage', 'utf8')
        fs.writeFileSync(path.join(fd, '20201301000000.csv'), 'garbage', 'utf8')
        assert.deepStrictEqual(listMonthTags(fd), ['20200101000000', '20200201000000'])
        let exp = [...jan, ...feb].map((v) => ({
            time: isoIn(v.fundingTime, 480),
            timeMs: v.fundingTime,
            rate: Number(v.fundingRate),
            rateText: v.fundingRate,
            markPrice: v.markPrice === '' ? null : Number(v.markPrice),
            rateType: v.rateType === '' ? null : v.rateType,
        }))
        assert.deepStrictEqual(readFunding(fdRoot, 'BTC', 'funding', { timeZone: tz }), exp)
        assert.deepStrictEqual(readFunding(fdRoot, 'BTC', 'funding'), exp, '未給opt: Asia/Taipei')
        assert.deepStrictEqual(readFunding(fdRoot, 'BTC', 'funding', null), exp, 'opt為null視為未給')
        assert.deepStrictEqual(WDwdataBinance().readFunding(fdRoot, 'BTC', 'funding', { timeZone: tz }), exp)
        //資料夾之列舉順序不定(依檔案系統)時仍依月遞增
        let rd = fs.readdirSync
        fs.readdirSync = (...a) => rd(...a).reverse()
        try {
            assert.deepStrictEqual(listMonthTags(fd), ['20200101000000', '20200201000000'])
            assert.deepStrictEqual(readFunding(fdRoot, 'BTC', 'funding', { timeZone: tz }), exp)
        }
        finally {
            fs.readdirSync = rd
        }
        //以別的時區讀即不合格而拋
        assert.throws(() => readFunding(fdRoot, 'BTC', 'funding', { timeZone: 'UTC' }), msgOf('invalid funding file: 20200101000000.csv'))
        //不合格即拋
        fs.writeFileSync(path.join(fd, '20200201000000.csv'), 'garbage', 'utf8')
        assert.throws(() => readFunding(fdRoot, 'BTC', 'funding', { timeZone: tz }), msgOf('invalid funding file: 20200201000000.csv'))
    })

    it('U7b readFunding 之引數檢測: 一般參數(fdData、name、type)與opt、timeZone給了而無效即同步拋固定訊息(不帶值)', function() {
        //W22: 一般參數無效即拋(K2、§5.1同步者throw); timeZone決定資料口徑, 無效即拋; opt本身無效(V4)
        let bads = [undefined, null, '', 0, 5, true, ['a'], {}, new String('a')] //eslint-disable-line no-new-wrappers
        for (let k of ['fdData', 'name', 'type']) {
            let m = `invalid ${k}: must be a non-empty string`
            let call = (v) => {
                let a = { fdData: fdRoot, name: 'BTC', type: 'funding' }
                a[k] = v
                return () => readFunding(a.fdData, a.name, a.type)
            }
            for (let i = 0; i < bads.length; i++) {
                assert.throws(call(bads[i]), msgOf(m), `${k} 第${i}個`)
            }
            assert.throws(call('a\0SECRET'), msgOf(`invalid ${k}: must not contain a NUL character`), `${k} NUL`)
        }
        assert.throws(() => readFunding(fdRoot, 'BTC', 'funding', []), msgOf('invalid opt: must be a readable object'))
        assert.throws(() => readFunding(fdRoot, 'BTC', 'funding', 'UTC'), msgOf('invalid opt: must be a readable object'))
        for (let v of ['', 5, true, {}, ['UTC']]) {
            assert.throws(() => readFunding(fdRoot, 'BTC', 'funding', { timeZone: v }), msgOf('invalid opt.timeZone: must be a non-empty string'), JSON.stringify(v))
        }
        assert.throws(() => readFunding(fdRoot, 'BTC', 'funding', { timeZone: 'SECRET/Zone' }), msgOf('invalid opt.timeZone: must be an IANA time zone name on this runtime, e.g. \'Etc/GMT-8\''))
        let g = {}
        Object.defineProperty(g, 'timeZone', {
            get() {
                throw new Error('SECRET')
            },
        })
        assert.throws(() => readFunding(fdRoot, 'BTC', 'funding', g), msgOf('invalid opt.timeZone: must be a non-empty string'))
    })

    it('U8 aggregateFunding: 某根之資金費率 = 結算時刻落在該根[開始, 結束)之各筆之和(十進位精確)與筆數; 各根之界線依時區與取得方式; 只列有結算之根', function() {
        //W21: 依週期彙整; 界線依 W3(getIntervalPlan)之直接下載與合併
        let D = 24 * H
        //合成: 每 (2h + 37分 + i毫秒) 一筆, 跨數週; 費率逐筆相異(小數位數不一); 另加同時刻之特別資金費率
        let rs = []
        for (let i = 0; i < 400; i++) {
            let ms = Date.parse('2020-01-05T22:00:00Z') + i * (2 * H + 37 * 60000) + i
            let s = i % 5 === 0 ? `${i % 2 ? '-' : ''}0.000${100 + i}` : `${i % 2 ? '-' : ''}0.${String(10000 + 137 * i).padStart(8, '0')}`
            rs.push({ timeMs: ms, rateText: s, rate: Number(s), rateType: 'Regular' })
        }
        rs.push({ timeMs: rs[7].timeMs, rateText: '-0.00123456', rate: -0.00123456, rateType: 'Special' })
        //界線之案: 恰為根之開始者屬該根, 恰為下一根之開始者屬下一根, 前1毫秒屬本根(UTC 4hr)
        let b0 = Date.parse('2020-03-01T04:00:00Z')
        rs.push({ timeMs: b0, rateText: '0.00000011', rate: 0.00000011 })
        rs.push({ timeMs: b0 + 4 * H - 1, rateText: '0.00000022', rate: 0.00000022 })
        rs.push({ timeMs: b0 + 4 * H, rateText: '0.00000044', rate: 0.00000044 })
        //日光節約切換(America/New_York 2020-03-08 07:00Z)前後之筆
        let dst = Date.parse('2020-03-08T07:00:00Z')
        rs.push({ timeMs: dst - H + 3, rateText: '0.00000055', rate: 0.00000055 })
        rs.push({ timeMs: dst + H + 4, rateText: '-0.00000066', rate: -0.00000066 })
        //oracle, 不經套件: 各根之開始(以 (t - phase) 取整), 以 BigInt 依各筆之小數位數對齊後加總
        let oracle = (openOf, offOf) => {
            let m = new Map()
            for (let v of rs) {
                let o = openOf(v.timeMs)
                m.set(o, [...(m.get(o) || []), v.rateText])
            }
            return [...m.keys()].sort((a, b) => a - b).map((o) => {
                let ss = m.get(o)
                let sc = Math.max(...ss.map((s) => (s.split('.')[1] || '').length))
                let tot = ss.reduce((a, s) => {
                    let [x, y = ''] = s.replace('-', '').split('.')
                    let v = BigInt(x + y.padEnd(sc, '0'))
                    return a + (s.startsWith('-') ? -v : v)
                }, 0n)
                let neg = tot < 0n
                let abs = (neg ? -tot : tot).toString().padStart(sc + 1, '0')
                let sumText = `${neg ? '-' : ''}${abs.slice(0, abs.length - sc)}.${abs.slice(abs.length - sc)}`
                return { time: isoIn(o, typeof offOf === 'function' ? offOf(o) : offOf), timeMs: o, sum: Number(sumText), sumText, count: ss.length }
            })
        }
        let fl = (t, p, s) => t - ((((t - p) % s) + s) % s)
        //UTC 之 4hr(直接下載): UTC 格線
        let r4 = aggregateFunding(rs, '4hr', { timeZone: 'UTC' })
        assert.deepStrictEqual(r4, oracle((t) => fl(t, 0, 4 * H), 0))
        let b = r4.filter((v) => v.timeMs === b0 || v.timeMs === b0 + 4 * H)
        assert.deepStrictEqual(b.map((v) => v.timeMs), [b0, b0 + 4 * H], '前提: 界線之筆分屬兩根')
        //台北之 1day(合併, 台北之 00:00 起訖)與 aggregateFrom none(直接下載, UTC 00:00 起訖, 時間字串為台北之 08:00)
        let rTpe = aggregateFunding(rs, '1day', { timeZone: 'Asia/Taipei' })
        assert.deepStrictEqual(rTpe, oracle((t) => fl(t, -8 * H, D), 480))
        assert.ok(rTpe.every((v) => v.time.endsWith('T00:00:00')))
        assert.deepStrictEqual(aggregateFunding(rs, '1day'), rTpe, '未給opt: Asia/Taipei、auto')
        assert.deepStrictEqual(aggregateFunding(rs, '1day', null), rTpe)
        let rNone = aggregateFunding(rs, '1day', { timeZone: 'Asia/Taipei', aggregateFrom: 'none' })
        assert.deepStrictEqual(rNone, oracle((t) => fl(t, 0, D), 480))
        assert.ok(rNone.every((v) => v.time.endsWith('T08:00:00')))
        //明給基底者同合併之界線
        assert.deepStrictEqual(aggregateFunding(rs, '1day', { timeZone: 'Asia/Taipei', aggregateFrom: '1hr' }), rTpe)
        //1week(UTC, 直接下載): 週一 UTC 00:00
        let rW = aggregateFunding(rs, '1week', { timeZone: 'UTC' })
        assert.deepStrictEqual(rW, oracle((t) => fl(t, 4 * D, 7 * D), 0))
        assert.ok(rW.every((v) => new Date(v.timeMs).getUTCDay() === 1))
        //1week(台北, 合併): 台北之週一 00:00
        let rWt = aggregateFunding(rs, '1week', { timeZone: 'Asia/Taipei' })
        assert.deepStrictEqual(rWt, oracle((t) => fl(t, 4 * D - 8 * H, 7 * D), 480))
        assert.ok(rWt.every((v) => v.time.endsWith('T00:00:00') && new Date(v.timeMs + 8 * H).getUTCDay() === 1))
        //1week 之錨點早於該筆(epoch 為週四): 1970-01-02 之筆屬 1969-12-29(週一)之根
        assert.deepStrictEqual(aggregateFunding([{ timeMs: 86400000, rateText: '0.0001' }], '1week', { timeZone: 'UTC' }), [{ time: '1969-12-29T00:00:00', timeMs: -259200000, sum: 0.0001, sumText: '0.0001', count: 1 }])
        //UTC+5:30 之 1hr(合併): 半點之界線; IANA名與固定偏移字串同
        let rK = aggregateFunding(rs, '1hr', { timeZone: 'Asia/Kolkata' })
        assert.deepStrictEqual(rK, oracle((t) => fl(t, -330 * 60000, H), 330))
        assert.deepStrictEqual(aggregateFunding(rs, '1hr', { timeZone: '+05:30' }), rK)
        //有日光節約之時區之直接下載(1hr): UTC 格線, 時間字串依當時之偏移(2020-03-08 起 -04:00)
        let rNy = aggregateFunding(rs, '1hr', { timeZone: 'America/New_York' })
        assert.deepStrictEqual(rNy, oracle((t) => fl(t, 0, H), (o) => (o < dst ? -300 : -240)))
        assert.ok(rNy.some((v) => v.timeMs >= dst) && rNy.some((v) => v.timeMs < dst), '前提: 跨日光節約之切換')
        //前提: 彙整量取到多種值
        assert.ok(new Set(rTpe.map((v) => v.count)).size >= 3, '前提: 每根筆數取到多種值')
        //順序無關: 打亂後相同; 不改寫輸入
        let shuffled = rs.filter((v, i) => i % 2).concat(rs.filter((v, i) => i % 2 === 0)).reverse()
        let copy = JSON.stringify(shuffled)
        assert.deepStrictEqual(aggregateFunding(shuffled, '4hr', { timeZone: 'UTC' }), r4)
        assert.strictEqual(JSON.stringify(shuffled), copy)
        //timeMs 之數字字串轉數值
        assert.deepStrictEqual(aggregateFunding(rs.map((v) => ({ ...v, timeMs: String(v.timeMs) })), '4hr', { timeZone: 'UTC' }), r4)
        //空陣列
        assert.deepStrictEqual(aggregateFunding([], '4hr', { timeZone: 'UTC' }), [])
    })

    it('U8b aggregateFunding 之引數檢測: records、interval、opt、timeZone、dayStart、aggregateFrom給了而無效即同步拋固定訊息(不帶值)', function() {
        //W22: 一般參數無效即拋(K2); 決定資料口徑之opt無效即拋(輸入檢測規格§11); records為列物件陣列(A2), 訊息帶索引
        for (let v of [undefined, null, '', 'abc', 5, {}, new Map()]) {
            assert.throws(() => aggregateFunding(v, '4hr'), msgOf('invalid records: must be an array'))
        }
        let ok = { timeMs: 1, rateText: '0.1' }
        //各筆須為一般物件(wsemi isPlainObj): 類別實例、Map、Date、已撤銷之Proxy亦拒
        class Rec {
            constructor() {
                this.timeMs = 1
                this.rateText = '0.1'
            }
        }
        let tagged = new Map([['timeMs', 1], ['rateText', '0.1']])
        for (let [i, v] of [undefined, null, 5, 'a', [1, 2], new Rec(), tagged, new Date(1), () => ({}), revoked()].entries()) {
            assert.throws(() => aggregateFunding([ok, v], '4hr'), msgOf('invalid records[1]: must be an object'), `第${i}案`)
        }
        //無原型之物件與帶偽Symbol.toStringTag之一般物件為一般物件
        let bare = Object.assign(Object.create(null), { timeMs: 3600000, rateText: '0.25' })
        let fake = { timeMs: 3600000, rateText: '0.5', [Symbol.toStringTag]: 'Array' }
        assert.deepStrictEqual(aggregateFunding([bare, fake], '4hr', { timeZone: 'UTC' }).map((v) => [v.timeMs, v.sumText, v.count]), [[0, '0.75', 2]])
        //BN11: timeMs 為毫秒時間戳之整數, 範圍同 wsemi iseint 之 'timestamp'(微秒時間戳等過大之值拒收)
        let TMS = 'timeMs: must be an integer millisecond timestamp from -62167219200000 to 253402300799999'
        let bads = [
            [{ rateText: '0.1' }, TMS],
            [{ timeMs: 'SECRET', rateText: '0.1' }, TMS],
            [{ timeMs: 1.5, rateText: '0.1' }, TMS],
            [{ timeMs: Infinity, rateText: '0.1' }, TMS],
            [{ timeMs: 2 ** 53, rateText: '0.1' }, TMS],
            [{ timeMs: '', rateText: '0.1' }, TMS],
            [{ timeMs: 1700000000000000, rateText: '0.1' }, TMS], //微秒時間戳(安全整數, 但非毫秒時間戳)
            [{ timeMs: '1700000000000000', rateText: '0.1' }, TMS],
            [{ timeMs: 253402300800000, rateText: '0.1' }, TMS], //上限加1
            [{ timeMs: -62167219200001, rateText: '0.1' }, TMS], //下限減1
            [{ timeMs: 1, rate: 0.1 }, 'rateText: must be a decimal string'],
            [{ timeMs: 1, rateText: 0.1 }, 'rateText: must be a decimal string'],
            [{ timeMs: 1, rateText: '1e-8' }, 'rateText: must be a decimal string'],
            [{ timeMs: 1, rateText: '' }, 'rateText: must be a decimal string'],
            [{ timeMs: 1, rateText: ' 0.1' }, 'rateText: must be a decimal string'],
            [{ timeMs: 1, rateText: 'SECRET' }, 'rateText: must be a decimal string'],
        ]
        for (let [v, m] of bads) {
            assert.throws(() => aggregateFunding([ok, ok, v], '4hr'), msgOf(`invalid records[2].${m}`), m)
        }
        let hostile = {}
        Object.defineProperty(hostile, 'timeMs', {
            get() {
                throw new Error('SECRET')
            },
        })
        assert.throws(() => aggregateFunding([hostile], '4hr'), msgOf('invalid records[0]: must be a readable object'))
        //各欄只讀一次(檢測之值即使用之值)
        let n = 0
        let once = {
            get timeMs() {
                n++
                return n === 1 ? 1000 : 'x'
            },
            rateText: '0.5',
        }
        assert.deepStrictEqual(aggregateFunding([once], '4hr', { timeZone: 'UTC' }).map((v) => [v.timeMs, v.sumText]), [[0, '0.5']])
        assert.strictEqual(n, 1)
        //interval
        for (let v of [undefined, '', '1h', 4, 'constructor']) {
            assert.throws(() => aggregateFunding([ok], v), /^Error: invalid interval: must be one of 1m, 3m, /)
        }
        //opt
        assert.throws(() => aggregateFunding([ok], '4hr', 'UTC'), msgOf('invalid opt: must be a readable object'))
        assert.throws(() => aggregateFunding([ok], '4hr', [1]), msgOf('invalid opt: must be a readable object'))
        assert.throws(() => aggregateFunding([ok], '4hr', revoked()), msgOf('invalid opt: must be a readable object'))
        assert.throws(() => aggregateFunding([ok], '4hr', { timeZone: 8 }), msgOf('invalid opt.timeZone: must be a non-empty string'))
        assert.throws(() => aggregateFunding([ok], '4hr', { timeZone: 'America/New_York' }), /^Error: invalid opt\.timeZone: must be a fixed-offset time zone/)
        //dayStart: 存在之日期, 文字之年份>=1970(0075經dayjs解為1975, 只看換算會放行), 且其00:00依timeZone換算不早於1970-01-01T00:00:00Z
        let mDay = msgOf('invalid opt.dayStart: must be a date string YYYY-MM-DD not earlier than 1970-01-01T00:00:00Z')
        for (let v of ['', 5, '2020-1-1', '2019-02-29', 'SECRET', '0000-01-01', '0050-06-15', '0099-12-31', '0075-01-01', '0100-01-01', '1969-12-31']) {
            assert.throws(() => aggregateFunding([ok], '4hr', { dayStart: v }), mDay, String(v))
            assert.throws(() => aggregateFunding([ok], '4hr', { dayStart: v, timeZone: 'UTC' }), mDay, `UTC ${v}`)
        }
        for (let timeZone of [undefined, 'Etc/GMT-8', '+08:00', 'Europe/London']) { //1970-01-01T00:00於此各時區換算為負值
            assert.throws(() => aggregateFunding([ok], '1day', { dayStart: '1970-01-01', timeZone, aggregateFrom: 'none' }), mDay, String(timeZone))
        }
        for (let timeZone of ['UTC', 'Etc/GMT+5']) {
            assert.strictEqual(aggregateFunding([ok], '4hr', { dayStart: '1970-01-01', timeZone }).length, 1, `下限照用 ${timeZone}`)
        }
        assert.strictEqual(aggregateFunding([ok], '4hr', { dayStart: '1970-01-02', timeZone: 'Etc/GMT-8' }).length, 1, '次日照用')
        for (let v of ['', 5, '1h', 'SECRET']) {
            assert.throws(() => aggregateFunding([ok], '4hr', { aggregateFrom: v }), /^Error: invalid opt\.aggregateFrom: must be one of auto, none, /, String(v))
        }
        let g = {}
        Object.defineProperty(g, 'aggregateFrom', {
            get() {
                throw new Error('SECRET')
            },
        })
        assert.throws(() => aggregateFunding([ok], '4hr', g), msgOf('invalid opt.aggregateFrom: must be one of auto, none or an interval key'))
    })

    it('U9 WDwdataBinance() 掛出之資金費率函數與各模組之同一函數', function() {
        //W20
        let wdd = WDwdataBinance()
        assert.strictEqual(wdd.downloadFunding, downloadFunding)
        assert.strictEqual(wdd.saveFunding, saveFunding)
        assert.strictEqual(wdd.syncFunding, syncFunding)
        assert.strictEqual(wdd.readFunding, readFunding)
        assert.strictEqual(wdd.aggregateFunding, aggregateFunding)
    })

})
