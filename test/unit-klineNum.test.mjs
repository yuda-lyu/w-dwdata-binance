import assert from 'assert/strict'
import isKlineNum from '../src/klineNum.mjs'


//規格: sgud/rule/rulebook_kline.md W5、W14(K線數值之單一判定, 下載之回應與合併之基底共用: 有限之數字或十進位數字字串, 可帶正負號、小數點、科學記號, 前後不得帶空白或換行)


describe('unit-klineNum', function() {

    it('KN1 收: 數字、交易所實際出現之各種字串寫法、科學記號', function() {
        //前五者為K線分段檔與溢價指數所見, 0E-8為公開資料檔所見(帳本W27)
        for (let v of ['84531.72000000', '-0.00043777', '0.00042008', '0', '720', '0E-8', '1e-7', '2E-7', '1.5e+3', '-1E-7', '+1', '.5', '1.', '007.5', '-0', 0, -0, 720, 1.5, -1.5, 1e-7, 1e21]) {
            assert.equal(isKlineNum(v), true, JSON.stringify(v))
        }
    })

    it('KN2 不收: 前後帶空白或換行之數字字串(半形、全形、不換行空白、Tab、CR、LF、BOM)', function() {
        for (let sp of [' ', '  ', '\t', '\n', '\r\n', '\u3000', '\u00a0', '\ufeff']) {
            for (let n of ['1', '1.5', '1e-7', '0E-8']) {
                for (let v of [`${sp}${n}`, `${n}${sp}`, `${sp}${n}${sp}`]) {
                    assert.equal(isKlineNum(v), false, JSON.stringify(v))
                }
            }
        }
    })

    it('KN3 不收: 非數字、非十進位寫法、超出可表示之範圍、非字串非數字', function() {
        for (let v of ['', ' ', 'a', '1 2', '1,234', '0x10', '1e', 'e5', '--1', 'NaN', 'Infinity', '1e400', '1e-400', NaN, Infinity, -Infinity, null, undefined, true, 1n, [], ['1'], {}, new Date(0)]) {
            assert.equal(isKlineNum(v), false, String(v))
        }
    })

})
