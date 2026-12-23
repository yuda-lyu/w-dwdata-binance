import WDwdataBinance from './src/WDwdataBinance.mjs'


async function test() {

    //wdd
    let wdd = WDwdataBinance()

    //BTC
    let name = 'BTC'

    //funding
    let type = 'funding'

    //幣安USDⓈ-M永續合約之資金費率歷史
    let endpoint = 'https://fapi.binance.com/fapi/v1/fundingRate'

    //BTCUSDT永續
    let symbol = 'BTCUSDT'

    //下載指定區間(依timeZone, timeEnd含該秒)
    let rs = await wdd.downloadFunding(endpoint, symbol, '2020-01-01T00:00:00', '2020-01-03T23:59:59', { timeZone: 'UTC' })
    console.log(rs.length, rs[0])
    // => 9 { time: '2020-01-01T00:00:00', timeMs: 1577836800000, rate: -0.00012359, rateText: '-0.00012359', markPrice: null, rateType: 'Regular' }

    //依週期彙整(UTC之日線)
    console.log(wdd.aggregateFunding(rs, '1day', { timeZone: 'UTC' })[0])
    // => { time: '2020-01-01T00:00:00', timeMs: 1577836800000, sum: -0.00034406, sumText: '-0.00034406', count: 3 }

    //落檔與續抓(存於 ./data/BTC/funding/fundingRate/ 之月檔), 每分鐘自已存之末筆續抓
    let p = wdd.syncFunding(name, type, endpoint, symbol, {
        dayStart: '2020-01-01',
        useShowLog: true,
    })
    p.run()

}
test()
// 9 { time: '2020-01-01T00:00:00', ... }
// { time: '2020-01-01T00:00:00', ... }
// syncFunding run... 2026-11-30T10:00:00
// get BTC funding funding [2020-01-01T00:00:00] -> [now] downloading...
// get BTC funding funding [2020-01-01T00:00:00] -> [now] finish added[...]
// syncFunding finish


//node g-fundingBTCUSDT.mjs
