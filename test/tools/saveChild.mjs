import saveData from '../../src/saveData.mjs'


//子行程: 以乾跑(不連網、不寫檔)呼叫 saveData, 印出待抓分段之標記(供 api-saveDataHang 於子行程內驗證, 使同步無窮迴圈之缺陷以子行程逾時現形, 不擋住測試行程)
//用法: node saveChild.mjs <fdData> <週期鍵> <dayStart>
let [fdData, interval, dayStart] = process.argv.slice(2)
let r = await saveData('T', 'price', 'http://127.0.0.1:9/api/v3/klines', 'TESTUSDT', interval, { fdData, dayStart, timeZone: 'UTC', useDryRun: true })
console.log(JSON.stringify({ tags: r.items.map((v) => v.tag) }))
