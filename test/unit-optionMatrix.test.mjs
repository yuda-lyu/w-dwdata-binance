import assert from 'assert'
import fs from 'fs'
import path from 'path'
import http from 'http'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { getFetchOpts } from '../src/requestKlines.mjs'
import { getGapOpts } from '../src/gaps.mjs'
import { getReader, readTimeSyncInterval } from '../src/opts.mjs'
import readRunOpts from '../src/fundingCommon.mjs'
import checkDataComplete from '../src/checkDataComplete.mjs'
import saveData from '../src/saveData.mjs'
import syncData from '../src/syncData.mjs'
import timers from '../src/timers.mjs'


//選項判定表(規則帳本W40)之資料驅動測試: 每個選項鍵逐一以〔未給、null、合法、數字字串、0、負數、小數、Infinity、NaN、'0x10'、非數字、超出上限〕呼叫真實函數
//規格(輸入檢測規格): K3 一般執行參數(給了而無效取預設,不拋)、§11 決定刪除/回收/寫入目標/資料口徑者(給了而無效即拋'invalid <名稱>: must be <種類描述>',不帶輸入值,先於任何連網、建夾、寫檔)、K7 數字字串轉數值、K4 其後一律使用轉換值

let fdRoot = './test/_tmp/unit-optionMatrix'
let ENDPOINT_DEAD = 'http://127.0.0.1:9/api/v3/klines' //無人監聽之埠: 若真的發出請求即以連線錯誤現形(而非預期之檢測訊息)


//GENERIC, 通用之無效或邊界值(標籤, 值)
let GENERIC = [
    ['zero', 0],
    ['negative', -1],
    ['fraction', 1.5],
    ['Infinity', Infinity],
    ['NaN', NaN],
    ['hex', '0x10'],
    ['text', 'abc'],
]


//acc, 整數類之判定(依規格: 數字或十進位數字字串,安全整數,於範圍內); 回傳轉換後之數值,不接受者回傳undefined
let acc = (v, lo, hi) => {
    let n = NaN
    if (typeof v === 'number') {
        n = v
    }
    else if (typeof v === 'string' && /^\d+$/.test(v)) {
        n = Number(v)
    }
    return Number.isSafeInteger(n) && n >= lo && n <= hi ? n : undefined
}


//cases, 一個整數鍵之全部輸入情形: [標籤, opt片段(未給為{}), 值]
let casesOf = (key, valid, hi) => {
    let cs = [
        ['unset', {}, undefined],
        ['null', { [key]: null }, undefined],
        ['valid', { [key]: valid }, valid],
        ['numStr', { [key]: String(valid) }, String(valid)],
    ]
    for (let [label, v] of GENERIC) {
        cs.push([label, { [key]: v }, v])
    }
    if (Number.isFinite(hi) && hi < Number.MAX_SAFE_INTEGER) {
        cs.push(['overMax', { [key]: hi + 1 }, hi + 1])
    }
    return cs
}


//TIMER_MAX, 計時器上限
let TIMER_MAX = 2147483647


//LENIENT, 一般執行參數(整數類): 給了而無效取預設,不拋; view把有效值(數值)轉為該鍵之可觀察結果
let OFFS = [5000, 30000, 90000] //擷取時刻相對末根名目收棒之偏移(毫秒), 供timeGrace之觀察
let LENIENT = [
    { id: 'getFetchOpts.retryTimes', key: 'retryTimes', def: 3, lo: 0, hi: 4294967295, valid: 7, read: (o) => getFetchOpts(o).retryTimes },
    { id: 'getFetchOpts.timeRetry', key: 'timeRetry', def: 1000, lo: 0, hi: TIMER_MAX, valid: 77, read: (o) => getFetchOpts(o).timeRetry },
    { id: 'getFetchOpts.timeRetryMax', key: 'timeRetryMax', def: 60000, lo: 0, hi: TIMER_MAX, valid: 77, read: (o) => getFetchOpts(o).timeRetryMax },
    { id: 'getFetchOpts.timeRequest', key: 'timeRequest', def: 30000, lo: 1, hi: TIMER_MAX, valid: 77, read: (o) => getFetchOpts(o).timeRequest },
    { id: 'getFetchOpts.netFailTimes', key: 'netFailTimes', def: 3, lo: 0, hi: 4294967295, valid: 7, read: (o) => getFetchOpts(o).netFailTimes },
    { id: 'readRunOpts.limit', key: 'limit', def: 1000, lo: 2, hi: 1000, valid: 500, read: (o) => readRunOpts('t', getReader('t', o)).fu.limit },
    { id: 'readRunOpts.timeRequestGap', key: 'timeRequestGap', def: 3500, lo: 0, hi: TIMER_MAX, valid: 77, read: (o) => readRunOpts('t', getReader('t', o)).fu.timeRequestGap },
    { id: 'readRunOpts.retryTimes', key: 'retryTimes', def: 3, lo: 0, hi: 4294967295, valid: 7, read: (o) => readRunOpts('t', getReader('t', o)).fo.retryTimes },
    { id: 'readTimeSyncInterval', key: 'timeSyncInterval', def: 60000, lo: 1, hi: TIMER_MAX, valid: 77, read: (o) => readTimeSyncInterval(getOptReader('t', o)) },
]


//OPTS_STRICT_INT, 決定資料口徑之整數鍵(給了而無效即拋): [id, 鍵, 下限, 上限, 種類描述, 以opt呼叫(合法時不拋)]
let completeCsv = (n) => {
    let rows = []
    for (let i = 0; i < n; i++) {
        let o = Date.parse('2023-11-01T00:00:00Z') + i * 4 * 3600 * 1000
        let f = (ms) => new Date(ms).toISOString().slice(0, 19)
        rows.push([f(o), 1, 2, 0.5, 1.5, 10, f(o + 4 * 3600 * 1000 - 1000), 15, 3, 5, 7].join(', '))
    }
    return rows.join('\n')
}
let CLOSE_MS = Date.parse('2023-11-01T00:00:00Z') + 2 * 4 * 3600 * 1000 //2筆之末根名目收棒
let baseComplete = { dataNum: 2, dataSec: 14400, mtimeMs: CLOSE_MS + 90000, timeZone: 'UTC' }
//callComplete, 以baseComplete呼叫checkDataComplete, 先移除被測之鍵(使「未給」確為未給)再套用o
let callComplete = (key, o) => {
    let b = { ...baseComplete }
    delete b[key]
    return checkDataComplete(completeCsv(2), { ...b, ...o })
}
let STRICT_INT = [
    { id: 'getGapOpts.noDataTimes', key: 'noDataTimes', lo: 1, hi: Number.MAX_SAFE_INTEGER, valid: 5, desc: 'a positive integer', call: (o) => getGapOpts(o) },
    { id: 'getGapOpts.timeNoData', key: 'timeNoData', lo: 0, hi: Number.MAX_SAFE_INTEGER, valid: 5, desc: 'a non-negative integer', call: (o) => getGapOpts(o) },
    { id: 'checkDataComplete.dataNum', key: 'dataNum', lo: 1, hi: Number.MAX_SAFE_INTEGER, valid: 2, desc: 'a positive integer', call: (o) => callComplete('dataNum', o), required: true },
    { id: 'checkDataComplete.dataSec', key: 'dataSec', lo: 1, hi: Number.MAX_SAFE_INTEGER, valid: 14400, desc: 'a positive integer', call: (o) => callComplete('dataSec', o), required: true },
]


//rejectMsg, 拒絕之訊息不得帶輸入值: 以含獨特字樣之值呼叫, 訊息不含該字樣
let SECRET = 'SECRET-value-xyz'


describe('unit-optionMatrix', function() {

    let sleepReal = timers.sleep
    let server = null
    let serverPort = 0
    let nReq = 0

    before(async function() {
        timers.sleep = async () => {}
        fs.rmSync(fdRoot, { recursive: true, force: true })
        server = http.createServer((req, res) => {
            nReq++
            setTimeout(() => {
                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end('[]')
            }, 40)
        })
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
        serverPort = server.address().port
    })

    after(async function() {
        timers.sleep = sleepReal
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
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

    //一般執行參數: 無效取預設(不拋), 有效(含數字字串)取轉換值
    for (let sp of LENIENT) {
        it(`OM1 ${sp.id}: 給了而無效取預設${sp.def}, 不拋; 合法與數字字串取數值`, function() {
            for (let [label, o, v] of casesOf(sp.key, sp.valid, sp.hi)) {
                let want = acc(v, sp.lo, sp.hi)
                want = want === undefined ? sp.def : want
                let got
                assert.doesNotThrow(() => {
                    got = sp.read(o)
                }, `${sp.id} ${label}`)
                assert.strictEqual(got, want, `${sp.id} ${label}`)
                assert.strictEqual(typeof got, 'number', `${sp.id} ${label}`)
            }
        })
    }

    //決定資料口徑之整數鍵: 給了而無效即拋(固定訊息), 合法與數字字串取數值
    for (let sp of STRICT_INT) {
        it(`OM2 ${sp.id}: 給了而無效即拋'invalid opt.${sp.key}: must be ${sp.desc}'(不帶輸入值); 合法與數字字串通過`, function() {
            let msg = `invalid opt.${sp.key}: must be ${sp.desc}`
            for (let [label, o, v] of casesOf(sp.key, sp.valid, sp.hi)) {
                let want = acc(v, sp.lo, sp.hi)
                let unset = v === undefined
                if (want === undefined && (!unset || sp.required)) {
                    assert.throws(() => sp.call(o), (err) => err.message === msg, `${sp.id} ${label}`)
                }
                else {
                    assert.doesNotThrow(() => sp.call(o), `${sp.id} ${label}`)
                }
            }
            //訊息不帶輸入值
            assert.throws(() => sp.call({ [sp.key]: SECRET }), (err) => err.message === msg && err.message.indexOf(SECRET) < 0)
        })
    }

    it('OM3 getGapOpts.useResetGaps: 只有true為啟用, 其餘(含未給、數字字串與各無效值)一律視為未給(false), 不拋', function() {
        //useResetGaps啟用時先刪除期間內各分段之缺根紀錄(屬刪除類), 故只認明確之true; 其餘取預設false(偏安全之一側, 不刪除)
        assert.strictEqual(getGapOpts({}).useResetGaps, false)
        assert.strictEqual(getGapOpts({ useResetGaps: null }).useResetGaps, false)
        assert.strictEqual(getGapOpts({ useResetGaps: true }).useResetGaps, true)
        for (let v of [false, 'true', '1', 1, 0, -1, 1.5, Infinity, NaN, '0x10', 'abc', {}, []]) {
            assert.strictEqual(getGapOpts({ useResetGaps: v }).useResetGaps, false, String(v))
        }
    })

    it('OM4 checkDataComplete.mtimeMs: 有限數(含數字字串)才取其值; 未給與無效視為無法確認收棒(noMtime), 不拋', function() {
        //mtimeMs不決定刪除量與資料口徑,偏安全之一側(判為不完整而重抓)
        let c = completeCsv(2)
        let rest = { ...baseComplete }
        delete rest.mtimeMs
        let reasonOf = (v) => checkDataComplete(c, { ...rest, mtimeMs: v }).reason
        assert.strictEqual(reasonOf(undefined), 'noMtime')
        assert.strictEqual(reasonOf(null), 'noMtime')
        assert.strictEqual(reasonOf(CLOSE_MS + 90000), '')
        assert.strictEqual(reasonOf(String(CLOSE_MS + 90000)), '')
        for (let v of [0, -1, 1.5]) {
            assert.strictEqual(reasonOf(v), 'beforeClose', String(v))
        }
        for (let v of [Infinity, NaN, '0x10', 'abc']) {
            assert.strictEqual(reasonOf(v), 'noMtime', String(v))
        }
    })

    it('OM5 checkDataComplete.timeGrace: 無效(含Infinity、\'0x10\'、超過上限)取預設60000(不拋); 合法與數字字串取數值', function() {
        //Infinity使分段永遠被判為未收棒而每次重抓, 故不接受; '0x10'於舊版被當16
        let c = completeCsv(2)
        let rest = { ...baseComplete }
        delete rest.mtimeMs
        let view = (o) => OFFS.map((off) => checkDataComplete(c, { ...rest, mtimeMs: CLOSE_MS + off, ...o }).complete)
        for (let [label, o, v] of casesOf('timeGrace', 10000, TIMER_MAX)) {
            let n = acc(v, 0, TIMER_MAX)
            n = n === undefined ? 60000 : n
            assert.deepStrictEqual(view(o), OFFS.map((off) => off >= n), `timeGrace ${label}`)
        }
    })

    it('OM6 checkDataComplete.timeZone: 給了而非非空字串、或不被辨識之時區名即拋(不帶輸入值); 未給用Asia/Taipei', function() {
        let call = (tz) => checkDataComplete(completeCsv(2), { ...baseComplete, ...(tz === undefined ? { timeZone: undefined } : { timeZone: tz }) })
        assert.doesNotThrow(() => call(undefined))
        assert.doesNotThrow(() => call(null))
        assert.doesNotThrow(() => call('UTC'))
        assert.doesNotThrow(() => call('America/New_York'))
        for (let [label, v] of [['numStr', '5'], ...GENERIC, ['blank', ''], ['space', ' ']]) {
            assert.throws(() => call(v), (err) => /^invalid opt\.timeZone: must be /.test(err.message) && err.message.indexOf('abc') < 0, `timeZone ${label}`)
        }
        assert.throws(() => call(SECRET), (err) => /^invalid opt\.timeZone: must be /.test(err.message) && err.message.indexOf(SECRET) < 0)
    })

    //saveData與syncData之決定資料口徑或寫入目標之鍵: 給了而無效即拋, 先於任何連網、建夾、寫檔
    let ENTRIES = {
        saveData: (opt) => saveData('T', 'price', ENDPOINT_DEAD, 'TESTUSDT', '4hr', { dayStart: '2026-12-01', timeZone: 'UTC', useDryRun: true, ...opt }),
        syncData: (opt) => syncData('T', 'price', ENDPOINT_DEAD, 'TESTUSDT', { dayStart: '2026-12-01', timeZone: 'UTC', interval: '4hr', ...opt }),
    }
    let STRICT_ANY = [
        { key: 'dayStart', valid: '2023-11-14', extra: [['feb30', '2024-02-30'], ['before1970', '1969-12-31'], ['blank', ''], ['isoTime', '2023-11-14T00:00:00']], entries: ['saveData', 'syncData'] },
        { key: 'timeZone', valid: 'Etc/GMT+5', extra: [['blank', ''], ['unknownName', 'Mars/Phobos']], entries: ['saveData', 'syncData'] },
        { key: 'aggregateFrom', valid: 'none', extra: [['unknownKey', '7hr']], entries: ['saveData', 'syncData'] },
        { key: 'useDryRun', valid: true, extra: [['str', 'true'], ['one', 1]], entries: ['saveData'], noUnset: true },
        { key: 'interval', valid: '1hr', extra: [['blank', ''], ['unknownKey', '7hr']], entries: ['syncData'] },
        { key: 'fdData', valid: null, extra: [['blank', ''], ['spaces', '   '], ['nul', 'a\0b']], entries: ['saveData', 'syncData'], onlyReject: true },
        { key: 'proxy', valid: null, extra: [['obj', {}], ['url', 'http://127.0.0.1:1']], entries: ['saveData', 'syncData'], onlyReject: true, rejectAll: true },
    ]
    for (let sp of STRICT_ANY) {
        for (let en of sp.entries) {
            it(`OM7 ${en}.${sp.key}: 給了而無效即拋invalid(不帶輸入值), 先於任何連網與建夾; 合法與未給通過`, async function() {
                let n = 0
                let fdOf = () => path.resolve(fdRoot, `${en}-${sp.key}-${n++}`)
                let run = async (frag) => {
                    let fd = fdOf()
                    let opt = { fdData: fd, ...frag }
                    let err = null
                    try {
                        await ENTRIES[en](opt)
                    }
                    catch (e) {
                        err = e
                    }
                    return { err, fd }
                }

                //未給與null: 取預設(不拋)
                if (!sp.noUnset && !sp.onlyReject) {
                    for (let frag of [{}, { [sp.key]: null }, { [sp.key]: undefined }]) {
                        let { err } = await run(frag)
                        assert.strictEqual(err, null, `${en}.${sp.key} unset ${err && err.message}`)
                    }
                }
                if (sp.onlyReject && !sp.rejectAll) {
                    let { err } = await run({})
                    assert.strictEqual(err, null, `${en}.${sp.key} unset ${err && err.message}`)
                }

                //合法
                if (!sp.onlyReject) {
                    let { err } = await run({ [sp.key]: sp.valid })
                    assert.strictEqual(err, null, `${en}.${sp.key} valid ${err && err.message}`)
                }

                //無效: 通用之無效值與數字字串、各鍵特有者, 皆拒絕, 訊息為'invalid ...', 不帶輸入值, 且未建立資料夾
                let bad = [['numStr', '5'], ...GENERIC, ...sp.extra]
                if (sp.rejectAll) {
                    bad = [...GENERIC, ...sp.extra, ['true', true], ['false', false]]
                }
                if (sp.key === 'fdData') {
                    //字串皆為合法路徑('5'、'0x10'、'abc'亦然), 只拒絕非字串、空白與含NUL者
                    bad = [...GENERIC.filter(([, v]) => typeof v !== 'string'), ['true', true], ['obj', {}], ...sp.extra]
                }
                for (let [label, v] of bad) {
                    let { err, fd } = await run({ [sp.key]: v })
                    assert.ok(err !== null, `${en}.${sp.key} ${label} 應拒絕`)
                    assert.ok(/^invalid /.test(err.message), `${en}.${sp.key} ${label} 訊息 ${err.message}`)
                    assert.ok(err.message.indexOf('abc') < 0 || sp.key === 'interval' || sp.key === 'aggregateFrom', `${en}.${sp.key} ${label} 不帶輸入值`)
                    if (sp.key !== 'fdData') {
                        assert.strictEqual(fs.existsSync(fd), false, `${en}.${sp.key} ${label} 先於建夾`)
                    }
                }

                //訊息不帶輸入值(fdData之字串皆為合法路徑, 以字串呼叫會於工作目錄建立資料夾, 故不測)
                if (sp.key !== 'fdData') {
                    let { err } = await run({ [sp.key]: SECRET })
                    assert.ok(err !== null && /^invalid /.test(err.message) && err.message.indexOf(SECRET) < 0, `${en}.${sp.key} 訊息不帶值`)
                }
            })
        }
    }

    //saveData之timeGrace(經乾跑之items觀察既有分段檔是否被判為完整)
    it('OM8 saveData.timeGrace: 無效(含Infinity、\'0x10\'、超過上限)取預設60000(不拋); 合法與數字字串取數值', async function() {
        let closeMs = Date.parse('2023-11-09T00:00:00Z') //2023-11-01起48筆(每筆4h)之末根名目收棒
        let fd = path.resolve(fdRoot, 'timeGrace')
        let dir = path.join(fd, 'T', 'price', '4hr')
        fs.mkdirSync(dir, { recursive: true })
        let fp = path.join(dir, '20231101000000.csv')
        fs.writeFileSync(fp, completeCsv(48), 'utf8')
        let view = async (o) => {
            let rs = []
            for (let off of OFFS) {
                fs.utimesSync(fp, new Date(), new Date(closeMs + off))
                let r = await saveData('T', 'price', ENDPOINT_DEAD, 'TESTUSDT', '4hr', { dayStart: '2023-11-01', timeZone: 'UTC', fdData: fd, useDryRun: true, ...o })
                rs.push(r.items.every((it) => it.tag !== '20231101000000')) //分段檔被判為完整(不在待抓清單)
            }
            return rs
        }
        for (let [label, o, v] of casesOf('timeGrace', 10000, TIMER_MAX)) {
            let n = acc(v, 0, TIMER_MAX)
            n = n === undefined ? 60000 : n
            assert.deepStrictEqual(await view(o), OFFS.map((off) => off >= n), `timeGrace ${label}`)
        }
    })

    //saveData之timeBudget(以本機假交易所之請求次數觀察: 預算逾時時只抓最新段)
    it('OM9 saveData.timeBudget: 無效(含Infinity、\'0x10\'、超過上限)取預設0(不限); 合法(1)與數字字串只抓最新段', async function() {
        let todayMs = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
        let dayStart = new Date(todayMs - 16 * 24 * 3600 * 1000).toISOString().slice(0, 10) //4hr之分段為8天: 最新段加2個舊段
        let n = 0
        let log = console.log
        console.log = () => {} //假交易所回空陣列, 下載函數會印出無效回應之訊息, 此處不關心
        try {
            for (let [label, o, v] of casesOf('timeBudget', 1, TIMER_MAX)) {
                let b = acc(v, 0, TIMER_MAX)
                b = b === undefined ? 0 : b
                nReq = 0
                await saveData('T', 'price', `http://127.0.0.1:${serverPort}/api/v3/klines`, 'TESTUSDT', '4hr', { dayStart, timeZone: 'UTC', fdData: path.resolve(fdRoot, `budget${n++}`), ...o })
                assert.strictEqual(nReq, b === 0 ? 3 : 1, `timeBudget ${label}`)
            }
        }
        finally {
            console.log = log
        }
    })

    it('OM10 syncData: 合法之選項建立後只回傳{ run, stop }, 不啟動計時器(未run不連網)', function() {
        let sd = ENTRIES.syncData({ fdData: path.resolve(fdRoot, 'sync') })
        assert.deepStrictEqual(Object.keys(sd).sort(), ['run', 'stop'])
        assert.strictEqual(typeof sd.run, 'function')
        assert.strictEqual(typeof sd.stop, 'function')
    })

})
