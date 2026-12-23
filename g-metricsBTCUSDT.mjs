import WDwdataBinance from './src/WDwdataBinance.mjs'


async function test() {

    //wdd
    let wdd = WDwdataBinance()

    //BTC
    let name = 'BTC'

    //metrics
    let type = 'metrics'

    //幣安USDⓈ-M合約之metrics歷史(公開資料檔之日檔所在之資料夾)
    let endpoint = 'https://data.binance.vision/data/futures/um/daily/metrics'

    //BTCUSDT
    let symbol = 'BTCUSDT'

    //下載指定區間(依timeZone, timeEnd含該秒; 逐UTC日各一個請求)
    let rs = await wdd.downloadMetrics(endpoint, symbol, '2024-01-01T00:00:00', '2024-01-01T23:59:59', { timeZone: 'UTC' })
    console.log(rs.length, rs[0])
    // => 288 { time: '2024-01-01T00:00:00', timeMs: 1704067200000, sumOpenInterest: 74006.266, sumOpenInterestValue: 3131493738.8974, countToptraderLongShortRatio: 1.3682031, sumToptraderLongShortRatio: 1.253668, countLongShortRatio: 1.50710938, sumTakerLongShortVolRatio: 1.31174499 }

    //依週期彙整(UTC之1小時; 各欄為根內最晚之快照)
    console.log(wdd.aggregateMetrics(rs, '1hr', { timeZone: 'UTC' })[0])
    // => { time: '2024-01-01T00:00:00', timeMs: 1704067200000, count: 12, timeLastMs: 1704070500000, sumOpenInterest: 73695.732, sumOpenInterestValue: 3131503297.618697, countToptraderLongShortRatio: 1.33857595, sumToptraderLongShortRatio: 1.26066648, countLongShortRatio: 1.47345593, sumTakerLongShortVolRatio: 1.30374857 }

    //落檔與續抓(存於 ./data/BTC/metrics/metrics/ 之月檔), 每小時自已存之末筆續抓(交易所每日發布前一日之檔一次)
    let p = wdd.syncMetrics(name, type, endpoint, symbol, {
        dayStart: '2020-09-01',
        timeSyncInterval: 60 * 60 * 1000,
        useShowLog: true,
    })
    p.run()

}
test()
// 288 { time: '2024-01-01T00:00:00', ... }
// { time: '2024-01-01T00:00:00', ... }
// syncMetrics run... 2026-12-02T16:39:47
// get BTC metrics metrics [2020-09-01T00:00:00] -> [now] downloading...
// get BTC metrics metrics [2020-09-01T00:00:00] -> [now] finish added[...] missing[...]
// syncMetrics finish


//node g-metricsBTCUSDT.mjs
