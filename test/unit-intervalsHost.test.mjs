import assert from 'assert'
import { getOffsets, readTimeZone, readDayStart } from '../src/intervals.mjs'
import { getReader } from '../src/opts.mjs'


//規格: sgud/rule/rulebook.md W40(timeZone 之檢測: 於 dayStart 起之期間內判定偏移為整分鐘; 偏移文字之判讀不依主機之預設語系)

describe('unit-intervalsHost', function() {

    it('IH1 getOffsets: 偏移文字固定以 en-US 取得, 主機之預設語系為使用非拉丁數字之語系(如 ar-EG)時結果不變', function() {
        let Real = Intl.DateTimeFormat
        let seen = []
        //模擬預設語系為 ar-EG 之主機: 未指定語系者改以 ar-EG 建立(其 longOffset 為 'غرينتش+٠٨:٠٠')
        Intl.DateTimeFormat = function(locales, opts) {
            seen.push(locales)
            return new Real(locales === undefined ? 'ar-EG' : locales, opts)
        }
        Intl.DateTimeFormat.supportedLocalesOf = Real.supportedLocalesOf
        try {
            assert.deepStrictEqual(getOffsets('Asia/Taipei', '2020-01-01'), [480])
            assert.deepStrictEqual(getOffsets('America/New_York', '2020-01-01'), [-300, -240])
        }
        finally {
            Intl.DateTimeFormat = Real
        }
        assert.ok(seen.length >= 2 && seen.every((v) => v === 'en-US'), `語系引數: ${JSON.stringify(seen)}`)
    })

    it('IH2 readTimeZone: 以 dayStart 起之期間檢測偏移(1970 年初之 Africa/Monrovia 偏移含秒而拒絕; 2020 年起為整分鐘而通過); 時區名無效即拒', function() {
        let call = (o) => {
            let rd = getReader('t', o)
            let d = readDayStart(rd)
            return readTimeZone(rd, d)
        }
        assert.throws(() => call({ timeZone: 'Africa/Monrovia', dayStart: '1970-01-02' }), (err) => err.message === 'invalid opt.timeZone: must be a time zone whose UTC offset is in whole minutes')
        assert.strictEqual(call({ timeZone: 'Africa/Monrovia', dayStart: '2020-01-01' }), 'Africa/Monrovia')
        //未給 dayStart(下載資金費率之入口只讀時區): 以預設起點檢測, 無效之時區名即拒
        let rd = getReader('t', { timeZone: 'Mars/Phobos' })
        assert.throws(() => readTimeZone(rd), (err) => /^invalid opt\.timeZone: must be an IANA time zone name on this runtime/.test(err.message))
    })

})
