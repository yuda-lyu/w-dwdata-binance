import assert from 'assert'
import path from 'path'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import * as cps from '../src/checkPaths.mjs'
import * as opts from '../src/opts.mjs'


//規格: sgud/rule/rulebook.md W23(組成路徑之參數: 單一判定, 判定與訊息為wsemi之chkPath)、W11(同步間隔之判定, syncData與syncFunding同一函數)、W25(opt本身)

//受測之函數(經命名空間取得: 修前版無readFdData、getReader時只使用到之案失敗, 不致整檔載入失敗)
let { checkStr, checkPathRoot, checkPathName } = cps
let readFdData = (...a) => cps.readFdData(...a)
let getReader = (...a) => opts.getReader(...a)
let readTimeSyncInterval = (...a) => opts.readTimeSyncInterval(...a)

//SEG, 路徑之一段不合格(非字串、空、NUL以外)之固定訊息(wsemi chkPath之segment訊息)
let SEG = (k) => `invalid ${k}: must be a single file or folder name (no path separators, not '.' or '..', no control characters or <>:"|?*, no trailing dot or space, not a Windows reserved device name)`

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

//NON_STR, 非字串與空字串
let NON_STR = () => [undefined, null, '', 0, 7, true, false, [], ['a'], {}, new String('a'), revoked()] //eslint-disable-line no-new-wrappers

//BAD, 依類別之不合格值(皆為非空字串且不含NUL); 各類別即規格W23所列之各項
let BAD = {
    '路徑分隔字元': ['a/b', 'a\\b', '/x', 'x/', '\\x', 'a/b/c', './x', 'SECRET/x'],
    '.與..': ['.', '..'],
    '..段': ['../x', '..\\x', 'x/..', 'x\\..\\y', '../../SECRET'],
    '保留裝置名': ['CON', 'con', 'Con', 'PRN', 'prn', 'AUX', 'aux', 'NUL', 'nul', 'COM0', 'COM1', 'com5', 'COM9', 'LPT0', 'LPT1', 'lpt9', 'COM\u00b9', 'com\u00b2', 'LPT\u00b3', 'CONIN$', 'conout$'],
    '保留裝置名含副檔名': ['NUL.txt', 'nul.mjs', 'CON.a.b', 'con .x', 'Com1.csv', 'lpt3 .tar.gz', 'AUX.'],
    '冒號(磁碟機代號與資料流)': ['C:', 'c:foo', 'D:', 'Z:x', 'a:b', 'CON:', 'BTC:USDT'],
    'Windows不允許之字元與控制字元': ['a<b', 'a>b', 'a"b', 'a|b', 'a?b', 'a*b', 'a\tb', 'a\nb', 'a\rb', 'a\u0001b', 'a\u001fb'],
    '尾端點或空白': ['BTC.', 'BTC ', '...', '.. ', '. ', 'CON ', 'a..'],
}

//BLANK, 純空白(含全形空白、不換行空白、U+FEFF): 會成為名稱看不見之檔案或資料夾
let BLANK = [' ', '   ', '\t', '\u3000', '\u00a0', '\ufeff', ' \u3000 ']

//WIN_NAME, 根資料夾路徑中Windows上其他程式無法開啟或刪除之名稱: 任一段為不帶副檔名之保留裝置名, 或以點、空白結尾
let WIN_NAME = ['CON', 'nul', './nul/x', 'D:/com1/x', './a./b', './a /b', 'a b ', 'x.', './...']
let MSG_WIN = (k) => `invalid ${k}: must not contain a name that is reserved on Windows or ends with a dot or space`

//onPlatform, 以指定之平台執行f
let onPlatform = (platform, f) => {
    let d = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: platform, configurable: true })
    try {
        assert.strictEqual(process.platform, platform, '前提')
        return f()
    }
    finally {
        Object.defineProperty(process, 'platform', d)
    }
}

//LEGAL, 合格之值(含看似保留名而非者、含點者、非ASCII、本套件之資料夾名)
let LEGAL = [
    'BTC', 'btc', '1000PEPE', 'BTC-USDT', 'BTC_USDT', 'price', 'premium', 'index', 'funding', 'S2', 'a..b', '..a', '.hidden', 'a b', ' x',
    'CONSOLE', 'CONX', 'xCON', 'COM10', 'LPT10', 'nul1', 'x.con', 'x.NUL', 'CON-1', 'COM', 'LPT', '比特幣', 'é', 'a+b', '(x)', 'a[1]', 'a=b', 'a\'b', 'a,b', 'a;b', 'a&b', 'a%b', 'a#b', 'a@b', 'a!b', 'a~b', 'a`b', 'a^b', '{x}', '$x',
    '4hr', '1m', '1week', '1day_tz+0800_d20200101_from8hr', '8hr_tz-0500_d20200101', 'fundingRate',
]


describe('unit-checkPaths', function() {

    it('P1 checkPathName: 非字串與空字串、含NUL、各類不合格值各以固定訊息拋錯(訊息不帶值)', function() {
        //W23: name、type、folder為路徑之一段; V19固定訊息
        for (let [i, v] of NON_STR().entries()) {
            assert.throws(() => checkPathName(v, 'name'), msgOf('invalid name: must be a non-empty string'), `非字串第${i}案`)
        }
        for (let v of ['\0', 'a\0b', 'SECRET\0', '..\0', 'CON\0']) {
            assert.throws(() => checkPathName(v, 'type'), msgOf('invalid type: must not contain a NUL character'), JSON.stringify(v))
        }
        for (let v of BLANK) {
            assert.throws(() => checkPathName(v, 'folder'), msgOf('invalid folder: must be a non-blank string'), JSON.stringify(v))
        }
        let n = 0
        for (let [cat, vs] of Object.entries(BAD)) {
            for (let v of vs) {
                n++
                assert.throws(() => checkPathName(v, 'folder'), msgOf(SEG('folder')), `${cat} ${JSON.stringify(v)}`)
            }
        }
        assert.ok(n >= 60, `前提: 不合格值 ${n}`)
    })

    it('P2 checkPathName: 合格值通過; 通過者於win32與posix之路徑解析皆恰為根資料夾下之一個同名項目', function() {
        //W23: 合法值行為不變; 通過之值只指向根資料夾內之一個項目
        for (let v of LEGAL) {
            assert.doesNotThrow(() => checkPathName(v, 'name'), JSON.stringify(v))
        }
        //窮舉: 由易生歧義之字元組成之長度1~4之全部字串
        let alpha = ['a', '.', ' ', '/', '\\', ':', 'C', '\0']
        let all = []
        let cur = ['']
        for (let k = 0; k < 4; k++) {
            cur = cur.flatMap((s) => alpha.map((c) => s + c))
            all.push(...cur)
        }
        let passed = 0
        for (let s of [...all, ...LEGAL, ...BLANK, ...Object.values(BAD).flat()]) {
            let ok = true
            try {
                checkPathName(s, 'name')
            }
            catch (err) {
                ok = false
            }
            if (ok) {
                passed++
                assert.strictEqual(path.win32.resolve('Q:\\r', s, 'tail'), `Q:\\r\\${s}\\tail`, JSON.stringify(s))
                assert.strictEqual(path.posix.resolve('/r', s, 'tail'), `/r/${s}/tail`, JSON.stringify(s))
            }
        }
        assert.ok(passed > 100 && passed < all.length, `前提: 窮舉中有通過者亦有拒收者(${passed}/${all.length})`)
    })

    it('P3 checkPathName: 判定不依執行環境之平台(於非Windows亦拒收保留名與冒號等)', function() {
        //W23: 各平台同一判定
        let d = Object.getOwnPropertyDescriptor(process, 'platform')
        try {
            for (let platform of ['linux', 'darwin', 'win32']) {
                Object.defineProperty(process, 'platform', { value: platform, configurable: true })
                assert.strictEqual(process.platform, platform, '前提')
                for (let v of ['NUL', 'con.txt', 'a:b', 'a<b', 'BTC.', 'a\\b']) {
                    assert.throws(() => checkPathName(v, 'name'), msgOf(SEG('name')), `${platform} ${v}`)
                }
                assert.doesNotThrow(() => checkPathName('BTC', 'name'))
            }
        }
        finally {
            Object.defineProperty(process, 'platform', d)
        }
    })

    it('P4 checkStr與checkPathRoot: 根資料夾路徑拒非字串、空字串、純空白與NUL(分隔字元、..、磁碟機代號合格)', function() {
        //W23: fdData為使用端指定之路徑
        for (let v of BLANK) {
            assert.throws(() => checkPathRoot(v, 'fdData'), msgOf('invalid fdData: must be a non-blank string'), JSON.stringify(v))
        }
        for (let v of ['./data', '../data', 'data', 'D:/x/data', 'D:\\x\\data', '/var/data', '.', '..', 'a b', ' a']) {
            assert.doesNotThrow(() => checkPathRoot(v, 'fdData'), JSON.stringify(v))
        }
        for (let v of NON_STR()) {
            assert.throws(() => checkPathRoot(v, 'fdData'), msgOf('invalid fdData: must be a non-empty string'))
            assert.throws(() => checkStr(v, 'symbol'), msgOf('invalid symbol: must be a non-empty string'))
        }
        assert.throws(() => checkPathRoot('data\0SECRET', 'opt.fdData'), msgOf('invalid opt.fdData: must not contain a NUL character'))
    })

    it('P5 readFdData: undefined與null視為未給(用./data); 給了而無效(非字串、空字串、含NUL、讀取拋錯)即拋固定訊息; 只讀自有屬性一次; 回傳絕對路徑(於呼叫當時定案)', function() {
        //W23: K線與資金費率之opt.fdData決定寫入目標, 單一判定(輸入參數之檢測機制 §11〈寫入或刪除目標之路徑 opt 比照〉); undefined與null以外之假值亦為給了
        let rf = (opt) => readFdData(getReader('t', opt))
        for (let [i, opt] of [undefined, null, {}, Object.create(null), { fdData: undefined }, { fdData: null }, { other: 'x' }].entries()) {
            assert.strictEqual(rf(opt), path.resolve('./data'), `未給第${i}案`)
        }
        for (let v of ['./data', '../d', 'a b', 'D:\\x\\data', '.', '..', 'x', path.resolve('x/y')]) {
            assert.strictEqual(rf({ fdData: v }), path.resolve(v), JSON.stringify(v))
        }
        let bad = [
            '', 0, 7, NaN, Infinity, true, false, [], ['x'], ['./data'], {}, { toString: () => './data' }, () => './data', 1n, Symbol('x'), new String('./data'), revoked(), //eslint-disable-line no-new-wrappers
        ]
        for (let [i, v] of bad.entries()) {
            assert.throws(() => rf({ fdData: v }), msgOf('invalid opt.fdData: must be a non-empty string'), `給了而無效第${i}案`)
        }
        for (let [i, v] of ['\0', 'd\0SECRET', 'SECRET\0'].entries()) {
            assert.throws(() => rf({ fdData: v }), msgOf('invalid opt.fdData: must not contain a NUL character'), `含NUL第${i}案`)
        }
        //讀取拋錯(存取器)亦為無效, 訊息固定而不帶原錯誤之文字
        let opt = {}
        Object.defineProperty(opt, 'fdData', {
            enumerable: true,
            get() {
                throw new Error('SECRET-GETTER')
            },
        })
        assert.throws(() => rf(opt), msgOf('invalid opt.fdData: must be a non-empty string'), '讀取拋錯')
        //跨套件規格V4、V11: 只讀自有屬性(繼承之鍵視為未給), 每鍵只讀一次(檢查之值即使用之值)
        Object.prototype.fdData = 'SECRET-INHERITED' //eslint-disable-line no-extend-native
        try {
            assert.strictEqual(rf({}), path.resolve('./data'), '繼承之鍵不讀')
        }
        finally {
            delete Object.prototype.fdData
        }
        let n = 0
        let once = {}
        Object.defineProperty(once, 'fdData', {
            enumerable: true,
            get() {
                n++
                return n === 1 ? './d1' : 'd\0x'
            },
        })
        let rd = getReader('t', once)
        assert.strictEqual(readFdData(rd), path.resolve('./d1'))
        assert.strictEqual(readFdData(rd), path.resolve('./d1'), '同一讀取函數再讀為同一值')
        assert.strictEqual(n, 1)
        //opt本身非一般物件: 經getReader之入口即拒; 未經getReader而以wsemi之讀取函數直接讀者, 由rd.strict拒(同一訊息)
        for (let [i, o] of ['x', 7, [], () => {}, new Map(), revoked()].entries()) {
            assert.throws(() => rf(o), msgOf('invalid opt: must be a readable object'), `getReader第${i}案`)
            assert.throws(() => readFdData(getOptReader('t', o)), msgOf('invalid opt: must be a readable object'), `rd.strict第${i}案`)
        }
    })

    it('P5b checkPathRoot與checkPathName之訊息與wsemi chkPath逐字相同(判定只在chkPath)', function() {
        //W23: 本套件只把chkPath之說明字串轉為拋錯, 不另寫判定
        let vs = [...NON_STR(), 'a\0b', '\0', 'BTC', './data', '..', ...BLANK, './ /x', ...WIN_NAME, ...Object.values(BAD).flat(), ...LEGAL]
        for (let [i, v] of vs.entries()) {
            for (let [fn, seg] of [[checkPathRoot, false], [checkPathName, true]]) {
                let exp = chkPath(v, 'name', seg ? { segment: true, nonBlank: true } : { nonBlank: true, winName: true })
                let got = ''
                try {
                    fn(v, 'name')
                }
                catch (err) {
                    got = err.message
                }
                assert.ok(got === exp, `第${i}案 ${fn === checkPathRoot ? 'root' : 'name'}`)
            }
        }
    })

    it('P7 根資料夾路徑(checkPathRoot、readFdData)於Windows另拒其他程式無法開啟或刪除之名稱(任一段為不帶副檔名之保留裝置名, 或以點、空白結尾); 非Windows不判定; 帶副檔名者與..等照收', function() {
        //W23: 於任何連網與建夾之前拒收(修前先送出請求或到建夾才失敗)
        let rf = (v) => readFdData(getReader('t', { fdData: v }))
        for (let v of WIN_NAME) {
            onPlatform('win32', () => {
                assert.throws(() => checkPathRoot(v, 'fdData'), msgOf(MSG_WIN('fdData')), v)
                assert.throws(() => rf(v), msgOf(MSG_WIN('opt.fdData')), v)
            })
            onPlatform('linux', () => {
                assert.doesNotThrow(() => checkPathRoot(v, 'fdData'), v)
                assert.strictEqual(rf(v), path.resolve(v))
            })
        }
        onPlatform('win32', () => {
            for (let v of ['./nul.txt', './console/x', '../x', './a/..', './.hidden', 'C:/x y/z', ' a/b']) {
                assert.doesNotThrow(() => checkPathRoot(v, 'fdData'), v)
                assert.strictEqual(rf(v), path.resolve(v))
            }
        })
    })

    it('P6 readTimeSyncInterval: 1~2147483647之整數(含十進位之數字字串)用之; 超出與其他無效值(含非十進位整數之寫法)用60000; debug時以固定訊息警告', function() {
        //W11: 超過計時器上限者setInterval會改以1毫秒觸發, 改用預設; 數字字串指十進位(輸入參數之檢測機制 K4、§3.1)
        let msgs = []
        let funLog = (m) => msgs.push(m)
        let read = (v, extra = {}) => readTimeSyncInterval(getOptReader('w-dwdata-binance t', { timeSyncInterval: v, funLog, ...extra }))
        let ok = [
            [undefined, 60000], [null, 60000], [1, 1], ['1', 1], [' 600000 ', 600000], [2147483647, 2147483647], ['2147483647', 2147483647],
            ['+7', 7], ['000012', 12], ['12.', 12], ['.5e1', 5], ['1E+3', 1000], ['1000.0', 1000], ['1.5e1', 15], ['\t5000\n', 5000],
        ]
        for (let [v, exp] of ok) {
            getOptReader.resetWarned()
            assert.strictEqual(read(v, { debug: true }), exp, String(v))
        }
        assert.deepStrictEqual(msgs, [], '合格值與未給不警告')
        let bad = [
            2147483648, 3000000000, '3000000000', 0, -1, 1.5, '1.5', 'abc', '', ' ', Infinity, NaN, true, [5], {}, 5000n,
            '0x10', '0X10', ' 0x10 ', '0b11', '0B11', '0o17', '0O17', '0x7FFFFFFF', '0x80000000', //非十進位
            '1000.0000000000000001', '0.9999999999999999999', '2147483647.0000000001', '2147483646.9999999999', //轉換後遺失精度(原值非整數)
            '1_000', '1,000', 'Infinity',
        ]
        for (let v of bad) {
            getOptReader.resetWarned()
            msgs.length = 0
            assert.strictEqual(read(v), 60000, String(v))
            assert.deepStrictEqual(msgs, [], 'debug未開不警告')
            assert.strictEqual(read(v, { debug: true }), 60000, String(v))
            assert.deepStrictEqual(msgs, ['[w-dwdata-binance t] invalid opt.timeSyncInterval: must be an integer from 1 to 2147483647, using default 60000'], String(v))
        }
        //只讀一次
        let n = 0
        let opt = {}
        Object.defineProperty(opt, 'timeSyncInterval', {
            enumerable: true,
            get() {
                n++
                return n === 1 ? 7 : 3000000000
            },
        })
        assert.strictEqual(readTimeSyncInterval(getOptReader('w-dwdata-binance t', opt)), 7)
        assert.strictEqual(n, 1)
    })

})
