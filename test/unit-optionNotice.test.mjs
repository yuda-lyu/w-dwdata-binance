import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { getFetchOpts } from '../src/requestKlines.mjs'
import { getGapOpts } from '../src/gaps.mjs'
import { getReader } from '../src/opts.mjs'
import readRunOpts from '../src/fundingCommon.mjs'
import checkDataComplete from '../src/checkDataComplete.mjs'
import saveData from '../src/saveData.mjs'
import syncData from '../src/syncData.mjs'


//一般執行參數給了而無效時之警告(規則帳本W40; 規格: opt.debug 為 true 時另輸出 '[tag] invalid opt.<鍵>: must be <種類描述>, using default <預設>')
//與 unit-optionMatrix 之分工: 該檔斷言各鍵取值(未給、合法、無效取預設), 本檔斷言各鍵之警告訊息(前綴、種類描述、預設描述), 並釘住嚴格整數鍵之下限(1 為合法)

let fdRoot = './test/_tmp/unit-optionNotice'
let ENDPOINT_DEAD = 'http://127.0.0.1:9/api/v3/klines' //乾跑不連網; 若真的發出請求即以連線錯誤現形

let INT0_32 = 'an integer from 0 to 4294967295'
let INT0_31 = 'an integer from 0 to 2147483647'
let INT1_31 = 'an integer from 1 to 2147483647'


//fetchRows, K線請求之選項: [鍵, 種類描述, 預設]
let fetchRows = [
    ['retryTimes', INT0_32, 3],
    ['timeRetry', INT0_31, 1000],
    ['timeRetryMax', INT0_31, 60000],
    ['timeRequest', INT1_31, 30000],
    ['netFailTimes', INT0_32, 3],
]
//fundingRows, 資金費率之執行參數(netFailTimes 不適用)
let fundingRows = [
    ['retryTimes', INT0_32, 3],
    ['timeRetry', INT0_31, 1000],
    ['timeRetryMax', INT0_31, 60000],
    ['timeRequest', INT1_31, 30000],
    ['limit', 'an integer from 2 to 1000', 1000],
    ['timeRequestGap', INT0_31, 3500],
    ['useShowLog', 'a boolean', false],
    ['timeSyncInterval', INT1_31, 60000],
]


//run, 以debug與funLog呼叫fn(opt), 回傳此鍵之警告(只取訊息含 'invalid opt.<鍵>:' 者)
let run = async (fn, key, bad) => {
    let msgs = []
    await fn({ [key]: bad, debug: true, funLog: (m) => msgs.push(m) })
    return msgs.filter((m) => m.includes(`invalid opt.${key}:`))
}

//badOf, 取各鍵「只在規格之範圍判定下才被拒」之無效值(同一行程內同一tag與鍵只警告一次, 故每鍵只能觀察一個值): 範圍下限為n者取n-1(如0之下限取-1, 1之下限取0), 使移除範圍設定之變異現形; 布林鍵取'abc'
let badOf = (desc) => {
    let m = /^an integer from (\d+) to /.exec(desc)
    return m === null ? 'abc' : Number(m[1]) - 1
}


//completeCsv, 一筆4h之K線(UTC)
let csvOne = () => {
    let o = Date.parse('2023-11-01T00:00:00Z')
    let f = (ms) => new Date(ms).toISOString().slice(0, 19)
    return [f(o), 1, 2, 0.5, 1.5, 10, f(o + 4 * 3600 * 1000 - 1000), 15, 3, 5, 7].join(', ')
}


describe('unit-optionNotice', function() {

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

    for (let [key, desc, def] of fetchRows) {
        it(`ON1 getFetchOpts.${key}: 無效時警告為 '[w-dwdata-binance getFetchOpts] invalid opt.${key}: must be ${desc}, using default ${def}'`, async function() {
            let bad = badOf(desc)
            let ms = await run((o) => getFetchOpts(o), key, bad)
            assert.deepStrictEqual(ms, [`[w-dwdata-binance getFetchOpts] invalid opt.${key}: must be ${desc}, using default ${def}`], String(bad))
            //合法時不警告
            let ok = await run((o) => getFetchOpts(o), key, 7)
            assert.deepStrictEqual(ok, [])
        })
    }

    for (let [key, desc, def] of fundingRows) {
        it(`ON2 readRunOpts.${key}: 無效時警告為 '[w-dwdata-binance syncFunding] invalid opt.${key}: must be ${desc}, using default ${def}'`, async function() {
            let bad = badOf(desc)
            let ms = await run((o) => readRunOpts('syncFunding', getReader('syncFunding', o)), key, bad)
            assert.deepStrictEqual(ms, [`[w-dwdata-binance syncFunding] invalid opt.${key}: must be ${desc}, using default ${def}`], String(bad))
        })
    }

    it('ON3 getGapOpts.useResetGaps: 非 true 之無效值警告為 must be true, using default false; true 與未給不警告', async function() {
        let ms = await run((o) => getGapOpts(o), 'useResetGaps', 'abc')
        assert.deepStrictEqual(ms, ['[w-dwdata-binance getGapOpts] invalid opt.useResetGaps: must be true, using default false'])
        assert.deepStrictEqual(await run((o) => getGapOpts(o), 'useResetGaps', true), [])
    })

    it('ON4 checkDataComplete.timeGrace、mtimeMs: 無效時警告含種類描述與預設; 合法不警告', async function() {
        let call = (o) => checkDataComplete(csvOne(), { dataNum: 1, dataSec: 14400, timeZone: 'UTC', mtimeMs: 1, ...o })
        let ms = await run(call, 'timeGrace', -1)
        assert.deepStrictEqual(ms, [`[w-dwdata-binance checkDataComplete] invalid opt.timeGrace: must be ${INT0_31}, using default 60000`])
        let mt = await run(call, 'mtimeMs', 'abc')
        assert.strictEqual(mt.length, 1)
        assert.ok(mt[0].startsWith('[w-dwdata-binance checkDataComplete] invalid opt.mtimeMs: must be a finite number, using default '), mt[0])
        assert.deepStrictEqual(await run(call, 'timeGrace', 5), [])
        assert.deepStrictEqual(await run(call, 'mtimeMs', 5), [])
    })

    it('ON5 checkDataComplete.dataNum、dataSec: 下限為1(1 合法, 0 拒絕且訊息固定)', function() {
        let base = { timeZone: 'UTC', mtimeMs: 1 }
        assert.doesNotThrow(() => checkDataComplete(csvOne(), { ...base, dataNum: 1, dataSec: 14400 }))
        assert.doesNotThrow(() => checkDataComplete(csvOne(), { ...base, dataNum: 1, dataSec: 1 }))
        assert.throws(() => checkDataComplete(csvOne(), { ...base, dataNum: 0, dataSec: 14400 }), (e) => e.message === 'invalid opt.dataNum: must be a positive integer')
        assert.throws(() => checkDataComplete(csvOne(), { ...base, dataNum: 1, dataSec: 0 }), (e) => e.message === 'invalid opt.dataSec: must be a positive integer')
    })

    for (let [key, desc, def] of [['timeGrace', INT0_31, 60000], ['timeBudget', INT0_31, 0], ['useShowLog', 'a boolean', false], ...fetchRows]) {
        it(`ON6 saveData.${key}: 無效時警告為 '[w-dwdata-binance saveData] invalid opt.${key}: must be ${desc}, using default ${def}'(乾跑, 不連網)`, async function() {
            let fd = path.resolve(fdRoot, `save-${key}`)
            let ms = await run((o) => saveData('T', 'price', ENDPOINT_DEAD, 'TESTUSDT', '4hr', { dayStart: '2023-11-01', timeZone: 'UTC', fdData: fd, useDryRun: true, ...o }), key, badOf(desc))
            assert.deepStrictEqual(ms, [`[w-dwdata-binance saveData] invalid opt.${key}: must be ${desc}, using default ${def}`])
        })
    }

    for (let [key, desc, def] of [['timeGrace', INT0_31, 60000], ['useShowLog', 'a boolean', false], ['timeSyncInterval', INT1_31, 60000], ...fetchRows]) {
        it(`ON7 syncData.${key}: 無效時警告為 '[w-dwdata-binance syncData] invalid opt.${key}: must be ${desc}, using default ${def}'(建立即讀選項, 不啟動)`, async function() {
            let fd = path.resolve(fdRoot, `sync-${key}`)
            let ms = await run((o) => {
                let sd = syncData('T', 'price', ENDPOINT_DEAD, 'TESTUSDT', { dayStart: '2026-12-01', timeZone: 'UTC', interval: '4hr', fdData: fd, ...o })
                sd.stop()
            }, key, badOf(desc))
            assert.deepStrictEqual(ms, [`[w-dwdata-binance syncData] invalid opt.${key}: must be ${desc}, using default ${def}`])
        })
    }

})
