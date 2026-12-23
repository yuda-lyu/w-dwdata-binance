import assert from 'assert/strict'
import { ms2time, ms2tag, time2ms } from '../src/timeZone.mjs'
import { install, setNow, uninstall } from './tools/fakeClock.mjs'


//規格: sgud/rule/rulebook.md W41(時刻與牆鐘字串之互轉之單一實作: 無效值之表示、目標時區之日光節約切換)

let at = (iso) => Date.parse(iso)
let NY = 'America/New_York'

//現在取美東之標準時間與日光節約時間各一(UTC偏移依序為-5與-4小時)
let WINTER = at('2026-12-24T00:00:00Z')
let SUMMER = at('2027-07-01T00:00:00Z')


describe('unit-timeZone', function() {

    before(function() {
        install(WINTER)
    })

    after(function() {
        uninstall()
    })

    it('TZ1 ms2time 與 ms2tag: 目標時區之牆鐘(不足秒者捨去), 依該時刻之偏移', function() {
        //W41: 毫秒轉牆鐘字串與14位數字
        assert.equal(ms2time(at('2023-03-11T18:30:00.999Z'), 'Asia/Taipei'), '2023-03-12T02:30:00')
        assert.equal(ms2tag(at('2023-03-11T18:30:00.999Z'), 'Asia/Taipei'), '20230312023000')
        assert.equal(ms2time(at('2023-01-15T05:00:00Z'), NY), '2023-01-15T00:00:00')
        assert.equal(ms2time(at('2023-07-15T04:00:00Z'), NY), '2023-07-15T00:00:00')
        assert.equal(ms2time(0, 'Asia/Kathmandu'), '1970-01-01T05:30:00')
        assert.equal(ms2tag(at('9999-12-31T23:59:59.999Z'), 'UTC'), '99991231235959')
    })

    it('TZ2 ms2time 與 ms2tag: 無效者為空字串(非有限數、字串、時區無效、換算後年份超出0000~9999)', function() {
        //W41
        for (let [v, tz] of [[NaN, 'UTC'], [Infinity, 'UTC'], [undefined, 'UTC'], [null, 'UTC'], ['1700000000000', 'UTC'], [0, ''], [0, 'Bad/Zone'], [at('9999-12-31T23:59:59.999Z'), 'Asia/Taipei']]) {
            assert.equal(ms2time(v, tz), '', `${String(v)} ${tz}`)
            assert.equal(ms2tag(v, tz), '', `${String(v)} ${tz}`)
        }
    })

    it('TZ3 time2ms: 日、秒、毫秒三種寫法依該時區換算; 年份0000~0099不對映為1900~1999', function() {
        //W41: 牆鐘字串轉毫秒
        assert.equal(time2ms('2023-03-26', 'Asia/Taipei'), at('2023-03-25T16:00:00Z'))
        assert.equal(time2ms('2023-03-26T05:00:00', 'Asia/Taipei'), at('2023-03-25T21:00:00Z'))
        assert.equal(time2ms('2023-03-26T05:00:00.123', 'Asia/Taipei'), at('2023-03-25T21:00:00.123Z'))
        assert.equal(time2ms('2023-07-15T00:00:00', NY), at('2023-07-15T04:00:00Z'))
        assert.equal(time2ms('1970-01-01T00:00:00', 'UTC'), 0)
        assert.equal(time2ms('0050-01-01T00:00:00', 'UTC'), at('0050-01-01T00:00:00Z'))
    })

    it('TZ4 time2ms: 無法解析者為 NaN 而非 null(與0比較須為假)', function() {
        //W41: 不合格式、不存在之日期或時刻、時區無效
        for (let [t, tz] of [['', 'UTC'], ['x', 'UTC'], ['Invalid Date', 'UTC'], ['2023-02-30T00:00:00', 'UTC'], ['2023-03-26T24:00:00', 'UTC'], ['2023-3-26', 'UTC'], ['2023-03-26 05:00:00', 'UTC'], ['2023-03-26T05:00:00Z', 'UTC'], ['10000-01-01T00:00:00', 'UTC'], [undefined, 'UTC'], [null, 'UTC'], [0, 'UTC'], ['2023-03-26', 'Bad/Zone'], ['2023-03-26', '']]) {
            let r = time2ms(t, tz)
            assert.ok(Number.isNaN(r), `${String(t)} ${tz}: ${String(r)}`)
            assert.equal(r >= 0, false)
        }
    })

    it('TZ5 time2ms: 目標時區不存在之時刻往後推移該時段之長度, 與現在之季節無關', function() {
        //W41: 美東 2023-03-12 02:00~03:00 不存在 ⇒ 02:30 得 03:30(EDT); 切換處兩側為一般時刻
        for (let now of [WINTER, SUMMER]) {
            setNow(now)
            assert.equal(time2ms('2023-03-12T02:30:00', NY), at('2023-03-12T07:30:00Z'))
            assert.equal(time2ms('2023-03-12T01:59:59', NY), at('2023-03-12T06:59:59Z'))
            assert.equal(time2ms('2023-03-12T03:00:00', NY), at('2023-03-12T07:00:00Z'))
        }
        setNow(WINTER)
    })

    it('TZ7 time2ms: 第3參數為later時出現兩次之時刻取較晚者; 只出現一次與不存在之時刻同預設', function() {
        //W41: 只供讀回分段檔時辨別第二次出現之列
        assert.equal(time2ms('2023-11-05T01:30:00', NY, 'later'), at('2023-11-05T06:30:00Z'))
        for (let t of ['2023-11-05T00:59:59', '2023-11-05T02:00:00', '2023-03-12T02:30:00', '2023-07-01T08:00:00']) {
            assert.equal(time2ms(t, NY, 'later'), time2ms(t, NY), t)
        }
        assert.ok(Number.isNaN(time2ms('2023-02-30T00:00:00', NY, 'later')))
    })

    it('TZ6 time2ms: 目標時區出現兩次之時刻恆取較早者, 與現在之季節無關', function() {
        //W41: 美東 2023-11-05 01:00~02:00 出現兩次(EDT 05:30Z、EST 06:30Z); 倫敦 2023-10-29 01:00~02:00(BST 00:30Z、GMT 01:30Z); 哈瓦那 2023-11-05 00:00~01:00(CDT 04:00Z、CST 05:00Z);
        //豪勳爵島 2023-04-02 01:30~02:00(只重複半小時; +11 為前一日 14:45Z、+10:30 為 15:15Z)
        for (let now of [WINTER, SUMMER]) {
            setNow(now)
            assert.equal(time2ms('2023-11-05T01:30:00', NY), at('2023-11-05T05:30:00Z'))
            assert.equal(time2ms('2023-10-29T01:30:00', 'Europe/London'), at('2023-10-29T00:30:00Z'))
            assert.equal(time2ms('2023-11-05', 'America/Havana'), at('2023-11-05T04:00:00Z'))
            assert.equal(time2ms('2023-04-02T01:45:00', 'Australia/Lord_Howe'), at('2023-04-01T14:45:00Z'))
            //切換處兩側為一般時刻
            assert.equal(time2ms('2023-11-05T00:59:59', NY), at('2023-11-05T04:59:59Z'))
            assert.equal(time2ms('2023-11-05T02:00:00', NY), at('2023-11-05T07:00:00Z'))
        }
        setNow(WINTER)
    })

})
