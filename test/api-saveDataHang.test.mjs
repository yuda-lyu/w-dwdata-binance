import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'


//規格: sgud/rule/rulebook.md W34(分段終點以 wsemi addHour/addSecond 計算)、W40(cfg 內之選項皆須傳入分段迴圈)
//分段迴圈之起點、步長若傳錯(如缺 dayStart、addHour 缺引數)會成為同步之無窮迴圈, 擋住事件迴圈而使單案逾時攔不住; 故於子行程內跑乾跑, 以子行程之逾時使其現形(不擋住測試行程)

let fdRoot = path.resolve('./test/_tmp/api-saveDataHang')
let child = path.resolve('./test/tools/saveChild.mjs')
let D = 24 * 3600 * 1000
let todayMs = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
let dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)
let tagOf = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '').slice(0, 14)


//run, 子行程乾跑(上限20秒)
let run = (interval, dayStart) => {
    let r = spawnSync(process.execPath, [child, path.join(fdRoot, `${interval}-${dayStart}`), interval, dayStart], { encoding: 'utf8', timeout: 20000, windowsHide: true })
    return r
}


describe('api-saveDataHang', function() {

    this.timeout(60000)

    before(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
    })

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        try {
            let fdTmp = path.dirname(fdRoot)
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

    for (let [interval, segDays] of [['4hr', 8], ['1day', 48]]) {
        it(`HG1 saveData ${interval}: 乾跑於子行程內有限時間完成, 待抓分段自 dayStart 起每 ${segDays} 天一段(分段迴圈之起點與步長不得傳錯)`, function() {
            let n = 3 //起點距今約 (n-1)*segDays+1 天, 共 n 段
            let dayStart = dayOf(todayMs - ((n - 1) * segDays + 1) * D)
            let r = run(interval, dayStart)
            assert.strictEqual(r.error, undefined, `子行程須於20秒內結束(同步無窮迴圈會逾時): ${r.error && r.error.code}`)
            assert.strictEqual(r.status, 0, r.stderr)
            let tags = JSON.parse(r.stdout.trim().split('\n').pop()).tags
            let expect = []
            for (let k = 0; k < n; k++) {
                expect.push(tagOf(Date.parse(`${dayStart}T00:00:00Z`) + k * segDays * D))
            }
            assert.deepStrictEqual([...tags].sort(), expect)
        })
    }

})
