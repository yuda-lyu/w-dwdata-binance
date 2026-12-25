import fs from 'fs'
import path from 'path'


//故障注入(只供測試): 令指定路徑之「指定函數、指定第幾次」之呼叫擲出系統錯誤, 其餘呼叫照常; 只換內建fs預設匯出之屬性(本套件與wsemi皆於呼叫當下經此物件取用), 結束即還原
//faults: [{ fn, fp, code, from, times }], fn為FNS之一; fp為路徑; code為錯誤代碼; from為自第幾次呼叫起失敗(預設1); times為失敗之次數(預設持續失敗)

let FNS = ['lstatSync', 'statSync', 'readFileSync', 'readdirSync']

let keyOf = (p) => path.resolve(String(p)).toLowerCase()

//faultErr, 同系統錯誤之形狀: 訊息與屬性皆含路徑, 供斷言固定訊息不帶路徑
let faultErr = (fn, fp, code) => Object.assign(new Error(`${code}: injected, ${fn} '${fp}'`), { code, syscall: fn, path: String(fp) })


/**
 * 於注入故障期間執行f，結束(含拋錯與reject)即還原。
 *
 * @param {Array} faults - [{ fn, fp, code, from, times }]
 * @param {Function} f - 要執行之函數，可為同步或回傳Promise
 * @returns {Object|Promise} f為同步者回傳 { r, err, hits, calls }，f回傳Promise者回傳resolve為同一物件之Promise；r為f之結果，err為f拋出(或reject)之錯誤(無則null)，hits與calls為各故障擲出錯誤之次數與該函數該路徑被呼叫之次數
 */
let withFault = (faults, f) => {
    let hits = faults.map(() => 0)
    let calls = faults.map(() => 0)
    let real = {}
    for (let fn of FNS) {
        real[fn] = fs[fn]
        let ks = faults.map((v, i) => i).filter((i) => faults[i].fn === fn)
        if (ks.length === 0) {
            continue
        }
        fs[fn] = (p, ...a) => {
            for (let i of ks) {
                let { fp, code, from = 1, times = Infinity } = faults[i]
                if (keyOf(p) !== keyOf(fp)) {
                    continue
                }
                calls[i]++
                if (calls[i] >= from && calls[i] < from + times) {
                    hits[i]++
                    throw faultErr(fn, p, code)
                }
            }
            return real[fn](p, ...a)
        }
    }
    let restore = () => {
        for (let fn of FNS) {
            fs[fn] = real[fn]
        }
    }
    let r
    try {
        r = f()
    }
    catch (err) {
        restore()
        return { r: undefined, err, hits, calls }
    }
    if (r && typeof r.then === 'function') {
        return r.then((v) => {
            restore()
            return { r: v, err: null, hits, calls }
        }, (err) => {
            restore()
            return { r: undefined, err, hits, calls }
        })
    }
    restore()
    return { r, err: null, hits, calls }
}


/**
 * 取得資料夾(含子資料夾)內各檔之內容(base64)，供比對「一個位元組都不動」；須於故障注入之外呼叫。
 *
 * @param {String} fd - 資料夾
 * @returns {Object} 回傳 { 相對路徑: 內容 }，依路徑遞增；資料夾不存在為空物件
 */
let snap = (fd) => {
    let r = {}
    let walk = (p, rel) => {
        for (let n of fs.readdirSync(p).sort()) {
            let q = path.join(p, n)
            if (fs.statSync(q).isDirectory()) {
                walk(q, `${rel}${n}/`)
            }
            else {
                r[`${rel}${n}`] = fs.readFileSync(q).toString('base64')
            }
        }
    }
    if (fs.existsSync(fd)) {
        walk(fd, '')
    }
    return r
}


export { withFault, faultErr, snap }
