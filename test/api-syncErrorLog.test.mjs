import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { format } from 'util'
import syncData from '../src/syncData.mjs'
import syncFunding from '../src/syncFunding.mjs'
import syncMetrics from '../src/syncMetrics.mjs'


//規格: sgud/rule/rulebook.md W42(錯誤之印出: 固定前綴加錯誤類別與代碼, 不含原始訊息、堆疊與本機路徑)
//定時同步之一輪失敗(saveData、saveFunding、saveMetrics 之 reject)時所印之訊息; 皆於送出任何請求前失敗(端點指向不監聽之埠, 不連網)
//暫存於 test/_tmp/api-syncErrorLog/

let fdRoot = path.resolve('./test/_tmp/api-syncErrorLog')
let EP = 'http://127.0.0.1:1/x'

//runOnce, 啟動一輪並等該輪結束(useShowLog 之 finish 為同步點, 防懸置上限30秒); 回傳 console.log 實際印出之各則文字(含傳入 Error 時之堆疊)
let runOnce = async (name, make) => {
    let si = globalThis.setInterval
    let ci = globalThis.clearInterval
    let log = console.log
    let outs = []
    let done = null
    let fin = new Promise((resolve) => {
        done = resolve
    })
    globalThis.setInterval = () => 1
    globalThis.clearInterval = () => {}
    console.log = (...a) => {
        outs.push(format(...a))
        if (a[0] === `${name} finish`) {
            done('finish')
        }
    }
    let guard = setTimeout(() => done('timeout'), 30000)
    try {
        let p = make()
        p.run()
        assert.equal(await fin, 'finish')
        p.stop()
    }
    finally {
        clearTimeout(guard)
        console.log = log
        globalThis.setInterval = si
        globalThis.clearInterval = ci
    }
    return outs
}

//check, 除執行與完成之訊息外恰一則, 為固定前綴加錯誤類別與代碼; 全部輸出不含堆疊、路徑與原始訊息
let check = (name, outs, exp) => {
    assert.equal(outs.length, 3, JSON.stringify(outs))
    assert.ok(outs[0].startsWith(`${name} run...`))
    assert.deepEqual(outs.slice(1), [exp, `${name} finish`])
    let all = outs.join('\n')
    for (let bad of ['    at ', 'node:internal', path.basename(path.dirname(fdRoot)), 'api-syncErrorLog', 'SECRET']) {
        assert.equal(all.indexOf(bad), -1, `不得含 ${bad}: ${all}`)
    }
}


describe('api-syncErrorLog', function() {

    before(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
    })

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
    })

    it('SE1 syncData: 該輪 reject(根資料夾之路徑為檔案, 建夾失敗)時印固定前綴、交易對與錯誤類別、代碼', async function() {
        //W42
        let fdData = path.join(fdRoot, 'blocker')
        fs.writeFileSync(fdData, 'x')
        let outs = await runOnce('syncData', () => syncData('BTC', 'price', EP, 'TESTUSDT', { fdData, dayStart: '2024-01-01', useShowLog: true }))
        check('syncData', outs, 'can not sync k-data for symbol[TESTUSDT] (Error ENOTDIR)')
    })

    for (let [name, sync, what] of [['syncFunding', syncFunding, 'funding-data'], ['syncMetrics', syncMetrics, 'metrics-data']]) {

        it(`SE2 ${name}: 該輪 reject(列舉月檔時系統拒絕存取)時印固定前綴、交易對與錯誤類別、代碼`, async function() {
            //W42: 系統錯誤之訊息含路徑, 不得印出
            let fdData = path.join(fdRoot, name)
            fs.mkdirSync(path.join(fdData, 'BTC', 'x', name === 'syncFunding' ? 'fundingRate' : 'metrics'), { recursive: true })
            let readdir0 = fs.readdirSync
            let n = 0
            fs.readdirSync = (p, ...a) => {
                if (String(p).startsWith(fdData)) {
                    n++
                    throw Object.assign(new Error(`EACCES: permission denied, scandir 'SECRET ${p}'`), { code: 'EACCES', path: String(p) })
                }
                return readdir0(p, ...a)
            }
            let outs = null
            try {
                outs = await runOnce(name, () => sync('BTC', 'x', EP, 'TESTUSDT', { fdData, dayStart: '2024-01-01', useShowLog: true }))
            }
            finally {
                fs.readdirSync = readdir0
            }
            assert.equal(n, 1, '前提: 確於列舉月檔時失敗')
            check(name, outs, `can not sync ${what} for symbol[TESTUSDT] (Error EACCES)`)
        })

    }

})
