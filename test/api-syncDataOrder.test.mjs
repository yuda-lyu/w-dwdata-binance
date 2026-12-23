import assert from 'assert'
import path from 'path'
import syncData from '../src/syncData.mjs'


describe('api-syncDataOrder', function() {

    let DEAD = 'http://127.0.0.1:9'
    let fd = path.join('test', '_tmp', 'api-syncDataOrder')

    //SO1: 建立時之檢測次序(先於啟動任何計時器): 時區須以dayStart起之期間檢測偏移, 且先於週期鍵之判定; 同時給了無效之時區與無效之週期鍵時, 以時區之訊息拒絕
    it('SO1 syncData: 1970年初之Africa/Monrovia(偏移含秒)搭配dayStart 1970-01-02與無效interval, 先以timeZone之訊息拒絕', function() {
        assert.throws(
            () => syncData('T', 'price', DEAD, 'TESTUSDT', { fdData: fd, dayStart: '1970-01-02', timeZone: 'Africa/Monrovia', interval: 5 }),
            (err) => err.message === 'invalid opt.timeZone: must be a time zone whose UTC offset is in whole minutes'
        )
    })

    //SO1b: 對照, 同一時區搭配2020年之dayStart時偏移為整分鐘, 時區之檢測通過, 改由其後之interval拒絕(證明上案之拒絕確由dayStart所在期間決定)
    it('SO1b syncData: 同一時區搭配dayStart 2020-01-01時時區通過, 無效interval於其後被拒', function() {
        assert.throws(
            () => syncData('T', 'price', DEAD, 'TESTUSDT', { fdData: fd, dayStart: '2020-01-01', timeZone: 'Africa/Monrovia', interval: 5 }),
            (err) => err.message === 'invalid opt.interval: must be a non-empty string'
        )
    })

    //SO2: 週期計畫須取得dayStart: 須合併之週期(1day)搭配之時區於dayStart起之期間內出現過日光節約(Asia/Taipei於1974至1979年有), 建立時即拒絕(先於啟動任何計時器); 同一時區搭配2020年之dayStart時期間內偏移固定而建立成功
    it('SO2 syncData: 1day搭配Asia/Taipei, dayStart為1970-01-02時因期間內有日光節約而於建立時拒絕, 為2020-01-01時建立成功', function() {
        assert.throws(
            () => syncData('T', 'price', DEAD, 'TESTUSDT', { fdData: fd, dayStart: '1970-01-02', timeZone: 'Asia/Taipei', interval: '1day' }),
            (err) => err.message.startsWith('invalid opt.timeZone: must be a fixed-offset time zone without daylight saving time')
        )
        let sd = syncData('T', 'price', DEAD, 'TESTUSDT', { fdData: fd, dayStart: '2020-01-01', timeZone: 'Asia/Taipei', interval: '1day' })
        assert.strictEqual(typeof sd.run, 'function')
        sd.stop()
    })

})
