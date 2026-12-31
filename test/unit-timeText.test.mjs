import assert from 'assert/strict'
import * as tz from '../src/timeZone.mjs'


//規格: sgud/rule/rulebook_time.md W38(downloadData之timeStart、timeEnd只收ISO形式之日期或時刻; 帶Z或±hh:mm者依其時差, 不帶者依timeZone; 不存在者無效)
//受測之函數(經命名空間取得: 修前版無此二函數時各案失敗, 不致整檔載入失敗): isTimeInput為寫法與存在之判定, timeInput2ms為換算(無效為NaN)
let isTimeInput = (...a) => tz.isTimeInput(...a)
let timeInput2ms = (...a) => tz.timeInput2ms(...a)

//BADS, 不收之寫法與不存在之日期或時刻
let BADS = [
    //不存在之日期或時刻(不論有無時差)
    '2024-02-30', '2023-02-29', '2100-02-29', '2024-13-01', '2024-00-10', '2024-01-00', '2024-04-31T08:00:00', '2024-01-01T24:00', '2024-01-01T24:00:00', '2024-01-01T25:00', '2024-01-01T10:60', '2024-01-01T10:00:60',
    '2024-02-30T00:00:00Z', '2023-02-29T00:00Z', '2024-13-01T00:00:00+08:00', '2024-01-01T24:00:00Z', '2024-01-01T10:60:00-05:00', '2024-02-30T00:00:00.000Z',
    //時差之寫法不合或超出範圍
    '2024-01-01Z', '2024-01-01+08:00', '2024-01-01T00:00:00z', '2024-01-01T00:00:00+0800', '2024-01-01T00:00:00+08', '2024-01-01T00:00:00+8:00', '2024-01-01T00:00:00+24:00', '2024-01-01T00:00:00+08:60', '2024-01-01T00:00:00 +08:00', '2024-01-01T00:00:00 Z', '2024-01-01T08-05:00', '2024-01-01T00:00:00Z+08:00', '2024-01-01T00:00:00ZZ',
    //缺欄、位數不足、其他分隔
    '2024', '2024-01', '2024-1-5', '2024-01-01T', '2024-01-01T08', '2024-01-01T8:00', '20240101', '20240101T080000', '2024/01/01', '2024-01-01t08:00:00', '2024-01-01  08:00:00', '2024-01-01\t08:00:00', '2024-01-01_08:00:00', '2024-01-01T08:00:00.5', '2024-01-01T08:00:00.1234', '2024-01-01T08:00:00,123',
    //前後空白、擴充年份、其他寫法
    ' 2024-01-01', '2024-01-01 ', '2024-01-01T08:00:00\n', '+002024-01-01T00:00:00Z', 'Nov 14 2023', '14 Nov 2023', '11/14/2023', 'Tue, 14 Nov 2023 00:00:00 GMT', '1700000000000', 'abc', '',
]


describe('unit-timeText', function() {

    it('TX1 isTimeInput: ISO形式之日期與時刻(時分、時分秒、時分秒毫秒; T或一個空白相接), 時刻可帶Z或±hh:mm', function() {
        //W38: 收下之寫法全集
        let bodies = ['2024-02-29T08:05', '2024-02-29T08:05:09', '2024-02-29T08:05:09.123', '2024-02-29 08:05', '2024-02-29 08:05:09', '2024-02-29 08:05:09.123']
        for (let v of ['2024-02-29', '2023-12-31', '0001-01-01', ...bodies.flatMap((b) => [b, `${b}Z`, `${b}+08:00`, `${b}-05:30`, `${b}+00:00`])]) {
            assert.equal(isTimeInput(v), true, v)
        }
    })

    it('TX2 isTimeInput: 不存在之日期或時刻(含24:00)、其他寫法與非字串皆為false', function() {
        for (let v of BADS) {
            assert.equal(isTimeInput(v), false, JSON.stringify(v))
        }
        for (let v of [undefined, null, 0, 20240101, 1700000000000, true, new Date(0), {}, ['2024-01-01'], NaN]) {
            assert.equal(isTimeInput(v), false, String(v))
        }
    })

    it('TX3 timeInput2ms: 帶Z或±hh:mm者依其時差, 與timeZone無關', function() {
        //W38: 期望值以Date.UTC手算
        let cases = [
            ['2024-01-01T00:00:00Z', Date.UTC(2024, 0, 1)],
            ['2024-01-01T00:00Z', Date.UTC(2024, 0, 1)],
            ['2024-01-01 00:00:00Z', Date.UTC(2024, 0, 1)],
            ['2024-01-01T00:00:00.123Z', Date.UTC(2024, 0, 1, 0, 0, 0, 123)],
            ['2024-01-01T00:00:00+08:00', Date.UTC(2023, 11, 31, 16)],
            ['2024-01-01T00:00+08:00', Date.UTC(2023, 11, 31, 16)],
            ['2024-01-01 00:00:00.456-05:30', Date.UTC(2024, 0, 1, 5, 30, 0, 456)],
            ['1970-01-01T00:00:00Z', 0],
        ]
        for (let [v, ms] of cases) {
            for (let timeZone of ['Asia/Taipei', 'UTC', 'America/New_York']) {
                assert.equal(timeInput2ms(v, timeZone), ms, `${v} ${timeZone}`)
            }
        }
    })

    it('TX4 timeInput2ms: 不帶時差者依timeZone; 日期為其00:00; 春季跳過之時刻往後推移、秋季重複之時刻取較早者', function() {
        let cases = [
            ['2024-01-01', 'Asia/Taipei', Date.UTC(2023, 11, 31, 16)],
            ['2024-01-01', 'UTC', Date.UTC(2024, 0, 1)],
            ['2024-01-01T08:30', 'Asia/Taipei', Date.UTC(2024, 0, 1, 0, 30)],
            ['2024-01-01 08:30:05', 'Asia/Taipei', Date.UTC(2024, 0, 1, 0, 30, 5)],
            ['2024-01-01T08:30:05.678', 'Asia/Taipei', Date.UTC(2024, 0, 1, 0, 30, 5, 678)],
            ['2024-01-01T00:00:00', 'America/New_York', Date.UTC(2024, 0, 1, 5)],
            //2024-03-10 02:00~03:00 不存在: 02:30 推移為 03:30 EDT
            ['2024-03-10T02:30:00', 'America/New_York', Date.UTC(2024, 2, 10, 7, 30)],
            //2024-11-03 01:00~02:00 出現兩次: 取較早之 EDT
            ['2024-11-03T01:30:00', 'America/New_York', Date.UTC(2024, 10, 3, 5, 30)],
        ]
        for (let [v, timeZone, ms] of cases) {
            assert.equal(timeInput2ms(v, timeZone), ms, `${v} ${timeZone}`)
        }
    })

    it('TX5 timeInput2ms: 無效之寫法為NaN; 換算後超出9999-12-31T23:59:59.999Z者為NaN(帶不帶時差相同)', function() {
        for (let v of BADS) {
            assert.equal(timeInput2ms(v, 'UTC'), NaN, JSON.stringify(v))
        }
        let last = 253402300799999 //9999-12-31T23:59:59.999Z
        assert.equal(timeInput2ms('9999-12-31T23:59:59.999Z', 'Asia/Taipei'), last)
        assert.equal(timeInput2ms('9999-12-31T22:59:59.999-01:00', 'UTC'), last)
        for (let v of ['9999-12-31T23:59:59-05:00', '9999-12-31T23:00:00.000-01:00', '9999-12-31T23:00-01:00']) {
            assert.equal(timeInput2ms(v, 'UTC'), NaN, v)
        }
        //不帶時差者依timeZone換算後以同一上限判定: 恰為上限者收, 晚1毫秒者不收
        assert.equal(timeInput2ms('9999-12-31T23:59:59', 'UTC'), 253402300799000)
        assert.equal(timeInput2ms('9999-12-31T23:59:59.999', 'UTC'), last)
        assert.equal(timeInput2ms('9999-12-31T23:59:59.999', 'Asia/Taipei'), last - 8 * 3600 * 1000)
        for (let timeZone of ['Etc/GMT+5', 'America/New_York']) {
            assert.equal(timeInput2ms('9999-12-31', timeZone), Date.UTC(9999, 11, 31, 5), timeZone)
            assert.equal(timeInput2ms('9999-12-31T18:59:59.999', timeZone), last, timeZone)
            for (let v of ['9999-12-31T19:00:00.000', '9999-12-31T19:00', '9999-12-31T23:59:59', '9999-12-31 23:59:59.999']) {
                assert.equal(timeInput2ms(v, timeZone), NaN, `${v} ${timeZone}`)
            }
        }
    })

})
