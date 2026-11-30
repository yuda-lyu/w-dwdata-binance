//連網實測(手動執行, 不在npm test內): 以幣安公開端點核對資金費率之下載、分頁、同一時刻附近之特別資金費率、落檔與續抓
//用法(於套件根): node test/tools/liveFunding.mjs [--only L5]
//只送交易對、起訖、筆數; 全部約13次請求, 依opt.timeRequestGap節制(limit不大於200者取700毫秒, 其限額為每IP每5分鐘500次)
//暫存於 ./test/_tmp/liveFunding/(結束時清除); 全部通過離開碼0, 有失敗(含斷網、地區封鎖)離開碼1
import assert from 'assert'
import fs from 'fs'
import path from 'path'
import downloadFunding, { downloadFundingDetail } from '../../src/downloadFunding.mjs'
import saveFunding, { readFunding } from '../../src/saveFunding.mjs'
import aggregateFunding from '../../src/aggregateFunding.mjs'


let EP = 'https://fapi.binance.com/fapi/v1/fundingRate'
let fdRoot = path.resolve('./test/_tmp/liveFunding')
let slow = { timeRequestGap: 3500 }
let small = { timeRequestGap: 700 }

//BTCUSDT 2020-01-01 ~ 2020-01-03(UTC)之9筆(歷史資料, 結算時刻有晚1、2毫秒者, 標記價格為空字串)
let FIX = [
    [1577836800000, '-0.00012359'],
    [1577865600000, '-0.00012383'],
    [1577894400000, '-0.00009664'],
    [1577923200002, '0.00003662'],
    [1577952000000, '0.00010000'],
    [1577980800000, '0.00000104'],
    [1578009600000, '-0.00001664'],
    [1578038400000, '-0.00001553'],
    [1578067200001, '0.00010000'],
]
let fixRecords = () => FIX.map(([ms, s]) => ({
    time: new Date(ms).toISOString().slice(0, 19),
    timeMs: ms,
    rate: Number(s),
    rateText: s,
    markPrice: null,
    rateType: 'Regular',
}))

let cases = []
let it = (name, fn) => cases.push({ name, fn })

it('L1 BTCUSDT 2020-01-01 ~ 03(UTC)為9筆; timeEnd含末筆所在之秒(末筆晚1毫秒)', async () => {
    let r = await downloadFunding(EP, 'BTCUSDT', '2020-01-01T00:00:00', '2020-01-03T23:59:59', { timeZone: 'UTC', ...slow })
    assert.ok(Array.isArray(r), '取不到幣安之資金費率歷史(斷網或地區封鎖)')
    assert.deepStrictEqual(r, fixRecords())
    let r2 = await downloadFunding(EP, 'BTCUSDT', '2020-01-03T00:00:00', '2020-01-03T16:00:00', { timeZone: 'UTC', ...slow })
    assert.deepStrictEqual(r2.map((v) => v.timeMs), [1578009600000, 1578038400000, 1578067200001])
})

it('L2 每頁4筆分3頁取完, 結果同一頁取完(交易所之startTime含端點)', async () => {
    let d = await downloadFundingDetail(EP, 'BTCUSDT', '2020-01-01T00:00:00', '2020-01-03T23:59:59', { timeZone: 'UTC', limit: 4, ...small })
    assert.ok(Array.isArray(d.result), '取不到幣安之資金費率歷史(斷網或地區封鎖)')
    assert.deepStrictEqual([d.complete, d.pages], [true, 3])
    assert.deepStrictEqual(d.result, fixRecords())
})

it('L3 AAPLUSDT 2026-05-10 16:00 ~ 05-11 08:00(UTC): 含特別資金費率; 每頁2筆與一頁取完逐筆相同', async () => {
    let a = await downloadFunding(EP, 'AAPLUSDT', '2026-05-10T16:00:00', '2026-05-11T08:00:00', { timeZone: 'UTC', ...slow })
    assert.ok(Array.isArray(a), '取不到幣安之資金費率歷史(斷網或地區封鎖)')
    assert.ok(a.some((v) => v.rateType === 'Special') && a.some((v) => v.rateType === 'Regular'), '前提: 區間內含兩種費率種類')
    let b = await downloadFunding(EP, 'AAPLUSDT', '2026-05-10T16:00:00', '2026-05-11T08:00:00', { timeZone: 'UTC', limit: 2, ...small })
    assert.deepStrictEqual(b, a)
})

it('L4 saveFunding 近3日: 首次寫入之各筆不遞減且不早於dayStart; 立即再跑只自末筆續抓, 不重複', async () => {
    let fdData = path.join(fdRoot, 'l4')
    let dayStart = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10)
    let r1 = await saveFunding('BTC', 'funding', EP, 'BTCUSDT', { fdData, dayStart, timeZone: 'UTC', ...slow })
    assert.strictEqual(r1.complete, true, '取不到幣安之資金費率歷史(斷網或地區封鎖)')
    assert.ok(r1.added >= 3, `近3日至少3筆(實得 ${r1.added})`)
    let rs1 = readFunding(fdData, 'BTC', 'funding', { timeZone: 'UTC' })
    assert.strictEqual(rs1.length, r1.added)
    assert.ok(rs1[0].timeMs >= Date.parse(`${dayStart}T00:00:00Z`))
    assert.ok(rs1.every((v, i) => i === 0 || v.timeMs > rs1[i - 1].timeMs))
    assert.ok(rs1.every((v) => Number.isFinite(v.rate) && Number.isFinite(v.markPrice)))
    let r2 = await saveFunding('BTC', 'funding', EP, 'BTCUSDT', { fdData, dayStart, timeZone: 'UTC', ...slow })
    assert.strictEqual(r2.complete, true)
    assert.strictEqual(r2.timeFrom, new Date(rs1[rs1.length - 1].timeMs).toISOString().slice(0, 19))
    let rs2 = readFunding(fdData, 'BTC', 'funding', { timeZone: 'UTC' })
    assert.strictEqual(rs2.length, rs1.length + r2.added)
    assert.deepStrictEqual(rs2.slice(0, rs1.length), rs1)
})

it('L5 BTCUSDT 2020-01(UTC)全月93筆; 2020-01-01之日彙整為3筆之和-0.00034406', async () => {
    let r = await downloadFunding(EP, 'BTCUSDT', '2020-01-01T00:00:00', '2020-01-31T23:59:59', { timeZone: 'UTC', ...slow })
    assert.ok(Array.isArray(r), '取不到幣安之資金費率歷史(斷網或地區封鎖)')
    assert.strictEqual(r.length, 93)
    let bars = aggregateFunding(r, '1day', { timeZone: 'UTC' })
    assert.deepStrictEqual([bars.length, bars[0].time, bars[0].sumText, bars[0].count], [31, '2020-01-01T00:00:00', '-0.00034406', 3])
})

//--only <字串>: 只跑名稱含此字串之案(減少請求次數)
let i = process.argv.indexOf('--only')
let only = i >= 0 ? process.argv[i + 1] : ''
cases = cases.filter((c) => c.name.indexOf(only) >= 0)

fs.rmSync(fdRoot, { recursive: true, force: true })
let nFail = 0
for (let c of cases) {
    try {
        await c.fn()
        console.log('PASS', c.name)
    }
    catch (err) {
        nFail++
        console.log('FAIL', c.name, String(err && err.message).slice(0, 500))
    }
}
fs.rmSync(fdRoot, { recursive: true, force: true })
try {
    let d = path.resolve('./test/_tmp')
    if (fs.existsSync(d) && fs.readdirSync(d).length === 0) {
        fs.rmdirSync(d)
    }
}
catch (err) {
    //忽略
}
console.log(`liveFunding: ${cases.length - nFail} passing, ${nFail} failing`)
process.exit(nFail === 0 ? 0 : 1)
