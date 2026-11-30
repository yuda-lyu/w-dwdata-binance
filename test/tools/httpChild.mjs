//api-http之子行程夾具: 以指定之端點呼叫一次downloadData, 結果印於stdout(代理設定由父行程以環境變數或啟動參數給予; 不帶.test.中綴)
import downloadData from '../../src/downloadData.mjs'

let [endpoint] = process.argv.slice(2)
let r = await downloadData(endpoint, 'TESTUSDT', '2023-11-14T00:00:00', '2023-11-14T01:59:59', '1h', { timeZone: 'UTC', retryTimes: 0, timeRequest: 10000 })
process.stdout.write(`RESULT ${r === undefined ? 'undefined' : r}\n`)
