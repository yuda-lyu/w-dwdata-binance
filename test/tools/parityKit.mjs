//對拍工具之共用部分(test/tools/parity.mjs 與 test/tools/parityFunding.mjs): 假時鐘、console 擷取、資料夾樹之列舉、雜湊
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'


let RealDate = globalThis.Date


/**
 * 假時鐘: 取代全域 Date 時, 無參數之 new Date() 與 Date.now() 取注入之時刻 clock.now; clock.step 非 0 時每讀一次前進 step 毫秒。
 * 呼叫端(本檔以外之第一個堆疊框)符合 reClientFrame 者(HTTP用戶端內部之讀取)不前進, 並計入 stats.clientReads(兩版所用之用戶端不同時其讀取次數不同, 非套件之行為)。
 *
 * @param {RegExp} reClientFrame - 不前進之呼叫端
 * @returns {Object} { clock, FakeDate, stats }
 */
let makeFakeClock = (reClientFrame) => {
    let clock = { now: 0, step: 0 }
    let stats = { clientReads: 0 }
    let readNow = () => {
        let v = clock.now
        if (clock.step === 0) {
            return v
        }
        let frame = String(new Error().stack).split('\n').slice(1).find((s) => s.indexOf('parityKit.mjs') < 0) || ''
        if (reClientFrame.test(frame)) {
            stats.clientReads++
            return v
        }
        clock.now += clock.step
        return v
    }
    class FakeDate extends RealDate {
        constructor(...a) {
            if (a.length === 0) {
                super(readNow())
            }
            else {
                super(...a)
            }
        }

        static now() {
            return readNow()
        }
    }
    return { clock, FakeDate, stats }
}


/**
 * console 擷取(不輸出): capture() 後 console.log、warn、error 之各次呼叫以一列字串存入 logs(錯誤物件為'名稱: 訊息'並附 code), uncapture() 還原。
 *
 * @returns {Object} { logs, capture, uncapture, reset }，logs為陣列(reset清空)
 */
let makeCapture = () => {
    let logs = []
    let consoleReal = { log: console.log, warn: console.warn, error: console.error }
    let fmt = (v) => (v instanceof Error ? `${v.name}: ${v.message}${v.code ? ` code=${v.code}` : ''}` : typeof v === 'string' ? v : JSON.stringify(v))
    return {
        logs,
        capture: () => {
            for (let k of ['log', 'warn', 'error']) {
                console[k] = (...a) => {
                    logs.push(`${k}: ${a.map(fmt).join(' ')}`)
                }
            }
        },
        uncapture: () => {
            Object.assign(console, consoleReal)
        },
        reset: () => {
            logs.length = 0
        },
    }
}


let sha = (s) => crypto.createHash('sha1').update(s).digest('hex')


/**
 * 資料夾樹內之項目(絕對路徑, 依名稱排序, 深度優先); 資料夾不存在時為空。
 *
 * @param {String} fd - 資料夾
 * @param {Boolean} [withDirs=false] - 是否另列各資料夾(以路徑分隔字元結尾)
 * @returns {Array} 路徑之陣列
 */
let listFiles = (fd, withDirs = false) => {
    let rs = []
    let walk = (d) => {
        if (!fs.existsSync(d)) {
            return
        }
        for (let n of fs.readdirSync(d).sort()) {
            let p = path.join(d, n)
            if (fs.statSync(p).isDirectory()) {
                if (withDirs) {
                    rs.push(`${p}${path.sep}`)
                }
                walk(p)
            }
            else {
                rs.push(p)
            }
        }
    }
    walk(fd)
    return rs
}


export { RealDate, makeFakeClock, makeCapture, sha, listFiles }
