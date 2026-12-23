//api-hostTimeZone 之子行程: 於父行程以 env.TZ 指定之主機時區, 以固定之輸入逐站跑時刻與牆鐘字串之互轉, 輸出各站之結果(各主機時區須得同一結果)
//用法: node hostTzChild.mjs <srcDir> <fdData> [now]; srcDir 為受測之 src 資料夾, fdData 為本子行程專用之暫存夾(結束時刪除); 給了 now(ISO時刻)者改跑 seasonSites, 「現在」固定於此(各季節須得同一結果)
//全程只連本機假交易所(listen(0)); 假時鐘使「現在」固定; timers.sleep 注入為不等待(只記錄毫秒數)
import fs from 'fs'
import http from 'http'
import path from 'path'
import { pathToFileURL } from 'url'
import { RealDate, install, setNow } from './fakeClock.mjs'

let [srcDir, fdData, nowSeason] = process.argv.slice(2)
let H = 3600 * 1000
let M = 60 * 1000
let TPE = 'Asia/Taipei'
let at = (iso) => RealDate.parse(iso)

//hostOffsets, 本行程之主機時區於2023年1月與7月之偏移(getTimezoneOffset), 供父行程斷言 env.TZ 確已生效
let hostOffsets = ['2023-01-15T00:00:00Z', '2023-07-15T00:00:00Z'].map((v) => new RealDate(v).getTimezoneOffset())

install(at('2023-08-01T00:00:00Z'))

let imp = (f) => import(pathToFileURL(path.resolve(srcDir, f)).href)
let { default: timers } = await imp('timers.mjs')
let { default: downloadData } = await imp('downloadData.mjs')
let { default: saveData } = await imp('saveData.mjs')
let { default: syncData } = await imp('syncData.mjs')
let { default: checkDataComplete } = await imp('checkDataComplete.mjs')
let { readCsvOpens, readGaps, openGapStore } = await imp('gaps.mjs')
let { getFetchOpts, requestKlines } = await imp('requestKlines.mjs')
let { default: downloadFunding, toFundingRecord } = await imp('downloadFunding.mjs')
let { default: saveFunding, readFunding, monthTagOf, monthBounds, formatFundingLine } = await imp('saveFunding.mjs')
let { default: aggregateFunding } = await imp('aggregateFunding.mjs')
let { default: syncFunding } = await imp('syncFunding.mjs')
let { default: downloadMetrics, toMetricsRecord } = await imp('downloadMetrics.mjs')
let { default: saveMetrics, METRICS_STORE } = await imp('saveMetrics.mjs')
let { default: aggregateMetrics } = await imp('aggregateMetrics.mjs')
let { default: syncMetrics } = await imp('syncMetrics.mjs')

let waits = []
timers.sleep = async (ms) => {
    waits.push(ms)
}

//假交易所: K線(/klines)依週期回應起訖內不晚於現在之各根(開盤價為自1970起之分鐘數, 逐根相異), missing 內之根不回; 資金費率回空陣列; metrics 之日檔皆404; script 依序覆寫回應
let reqs = []
let script = []
let missing = new Set()
let STEP = { '1m': M, '3m': 3 * M, '30m': 30 * M, '1h': H, '2h': 2 * H, '1d': 24 * H }
let server = http.createServer((req, res) => {
    let u = new URL(req.url, 'http://127.0.0.1')
    let q = u.searchParams
    let s = Number(q.get('startTime'))
    let e = Number(q.get('endTime'))
    reqs.push(u.pathname.indexOf('.zip') >= 0 ? path.basename(u.pathname, '.zip').slice(-10) : [s, e])
    let r = script.length > 0 ? script.shift() : null
    if (r === null && u.pathname === '/klines') {
        let step = STEP[q.get('interval')]
        let rows = []
        for (let o = Math.ceil(s / step) * step; o <= e && o <= Date.now(); o += step) {
            if (!missing.has(o)) {
                rows.push([o, String(o / M), String(o / M + 2), String(o / M - 2), String(o / M + 1), '3', o + step - 1, '4', 5, '6', '7', '0'])
            }
        }
        r = { status: 200, body: rows }
    }
    if (r === null) {
        r = u.pathname.indexOf('.zip') >= 0 ? { status: 404, body: '' } : { status: 200, body: [] }
    }
    res.writeHead(r.status, { 'Content-Type': 'application/json', ...(r.headers || {}) })
    res.end(JSON.stringify(r.body))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let base = `http://127.0.0.1:${server.address().port}`

let logs = []
let logReal = console.log
console.log = (...a) => {
    logs.push(a.join(' '))
}
let waitLog = async (text) => {
    while (logs.indexOf(text) < 0) {
        await new Promise((resolve) => setImmediate(resolve))
    }
}

//noDelay, 執行 f 期間把K線每次2xx回應後之固定延遲(100毫秒)縮為0(分段數多之站用)
let noDelay = async (f) => {
    let st = globalThis.setTimeout
    globalThis.setTimeout = (cb, ms, ...a) => st(cb, ms === 100 ? 0 : ms, ...a)
    try {
        return await f()
    }
    finally {
        globalThis.setTimeout = st
    }
}

//csvs, 資料夾內各CSV { 檔名: 各列前兩欄(時間、開盤價) }
let csvs = (fd) => {
    let r = {}
    for (let n of fs.readdirSync(fd).filter((v) => v.endsWith('.csv')).sort()) {
        r[n] = fs.readFileSync(path.join(fd, n), 'utf8').split('\n').map((l) => l.split(', ').slice(0, 2).join(' '))
    }
    return r
}

//INSTANTS, 格式化之時刻: 其台北牆鐘落在某主機時區開始日光節約時跳過之一小時內(依序為 America/Havana、America/New_York、Europe/London), 末者為一般時刻
let INSTANTS = ['2023-03-11T16:30:00Z', '2023-03-11T18:30:00Z', '2023-03-25T17:30:00Z', '2023-07-01T00:30:00Z'].map(at)

//各站: 名稱 -> 執行(回傳可序列化之結果)
let sites = {

    toFundingRecord: () => INSTANTS.map((t) => toFundingRecord({ fundingTime: t, fundingRate: '0.1' }, TPE).time),
    toMetricsRecord: () => INSTANTS.map((t) => toMetricsRecord({ timeMs: t, values: ['', '', '', '', '', ''] }, TPE).time),
    fundingLine: () => INSTANTS.map((t) => formatFundingLine({ fundingTime: t, fundingRate: '0.1', markPrice: '', rateType: '' }, TPE).slice(0, 19)),
    metricsLine: () => INSTANTS.map((t) => METRICS_STORE.formatLine({ timeMs: t, values: ['', '', '', '', '', ''] }, TPE).slice(0, 19)),
    aggregateFunding: () => aggregateFunding(INSTANTS.map((t) => ({ timeMs: t, rateText: '0.1' })), '1hr', { timeZone: TPE, aggregateFrom: 'none', dayStart: '2023-01-01' }).map((v) => v.time),
    aggregateMetrics: () => aggregateMetrics(INSTANTS.map((t) => ({ timeMs: t })), '1hr', { timeZone: TPE, aggregateFrom: 'none', dayStart: '2023-01-01' }).map((v) => v.time),

    //月之tag與起訖
    monthTagOf: () => monthTagOf(at('1994-12-30T21:00:00Z'), TPE),
    monthBounds: () => monthBounds('20080601000000', TPE),

    //解析: 末列開始時間之名目收棒恰為擷取時刻者完整, 早1毫秒者未收棒
    checkDataComplete: () => ['2023-03-26T05:00:00', '2023-07-01T05:00:00'].map((w) => {
        let tClose = at(`${w}+08:00`) + H
        let c = `${w}, 1, 1, 1, 1, 1, ${w}, 1, 1, 1, 1`
        return [tClose, tClose - 1].map((mtimeMs) => checkDataComplete(c, { dataNum: 1, dataSec: 3600, mtimeMs, timeGrace: 0, timeZone: TPE }).reason)
    }),
    readCsvOpens: () => {
        fs.mkdirSync(fdData, { recursive: true })
        let fp = path.join(fdData, 'opens.csv')
        fs.writeFileSync(fp, ['2023-03-26T00:00:00, 1', '2023-03-26T05:00:00, 1', '2023-07-01T05:00:00, 1', 'x, 1'].join('\n'))
        return [...readCsvOpens(fp, TPE)]
    },

    //紀錄檔: 範圍之 from 與 to 分在主機切換前後之兩側(解析不一致即整檔不合格)
    readGaps: () => {
        let fd = path.join(fdData, 'G', 'price', '3m')
        fs.mkdirSync(fd, { recursive: true })
        let iso = '2023-04-01T00:00:00.000Z'
        let rg = { tag: '20230326000000', from: '2023-03-26T00:57:00', to: '2023-03-26T01:00:00', n: 2, state: 'pending', validCount: 1, firstValid: iso, lastValid: iso, lastKind: 'missing', lastHttpStatus: 200, lastCode: null, uncounted: 0, lastUncountedKind: null, markedAt: null }
        fs.writeFileSync(path.join(fd, '_gaps.json'), JSON.stringify({ v: 1, interval: '3m', timeZone: TPE, ranges: [rg] }))
        let gs = openGapStore(fd, { interval: '3m', timeZone: TPE })
        return [readGaps(fdData, 'G', 'price', '3m').map((v) => [v.from, v.to]), gs.recAt(rg.tag, at('2023-03-25T17:00:00Z')) !== undefined]
    },

    //請求之起訖(解析)、各列之時間與截至現在之結束時間(格式化)
    downloadData: async () => {
        setNow(at('2023-03-11T18:30:00Z'))
        let a = await downloadData(`${base}/klines`, 'TESTUSDT', '2023-03-12T00:00:00', '2023-03-12T02:59:59', '1h', { timeZone: TPE })
        setNow(at('2023-08-01T00:00:00Z'))
        await downloadData(`${base}/klines`, 'TESTUSDT', '2023-03-26T05:00:00', '2023-03-26T05:59:59', '1h', { timeZone: TPE })
        return { reqs, rows: a.split('\n').map((l) => [l.slice(0, 19), l.split(', ')[6]]) }
    },
    downloadFunding: async () => {
        await downloadFunding(`${base}/funding`, 'TESTUSDT', '2023-03-26T05:00:00', '2023-03-26T06:00:00', { timeZone: TPE })
        return reqs
    },
    downloadMetrics: async () => {
        await downloadMetrics(`${base}/metrics`, 'TESTUSDT', '2023-03-26T07:30:00', '2023-03-26T12:00:00', { timeZone: TPE, timeRequestGap: 0 })
        await downloadMetrics(`${base}/metrics`, 'TESTUSDT', '2023-03-25T20:00:00', '2023-03-26T07:30:00', { timeZone: TPE, timeRequestGap: 0 })
        return reqs
    },
    saveFunding: async () => {
        setNow(at('2023-10-30T00:00:00Z'))
        let r = await saveFunding('BTC', 'funding', `${base}/funding`, 'TESTUSDT', { fdData, dayStart: '2023-10-29', timeZone: 'Etc/GMT+5' })
        return [r.timeFrom, reqs.map((v) => v[0])]
    },
    saveMetrics: async () => {
        setNow(at('2023-10-30T00:00:00Z'))
        let r = await saveMetrics('BTC', 'metrics', `${base}/metrics`, 'TESTUSDT', { fdData, dayStart: '2023-10-29', timeZone: 'Etc/GMT+5', timeRequestGap: 0 })
        return r.timeFrom
    },

    //直接下載: 分段檔之檔名、各列之時間、缺根之紀錄, 及以現在之牆鐘決定之最末分段
    saveData: async () => {
        setNow(at('2023-03-11T19:30:00Z'))
        missing = new Set([at('2023-03-11T18:30:00Z')])
        let r = await saveData('BTC', 'price', `${base}/klines`, 'TESTUSDT', '1m', { fdData, dayStart: '2023-03-12', timeZone: TPE })
        let files = csvs(path.join(fdData, 'BTC', 'price', '1m'))
        return { files: Object.keys(files).map((n) => [n, files[n].length, files[n][0], files[n][files[n].length - 1]]), gaps: r.gaps.map((v) => [v.tag, v.from]), items: r.items.map((v) => [v.tag, v.ts, v.te]) }
    },
    //1m 之各分段(每小時一段): 起始日為美東之切換日, 兩日之範圍各含修前寫到同一檔之兩段(台北 14:00 與 15:00、01:00 與 02:00)
    saveDataHours: async () => {
        let r = {}
        for (let [name, now] of [['2023-03-12', '2023-03-12T07:30:00Z'], ['2023-11-05', '2023-11-04T19:30:00Z']]) {
            setNow(at(now))
            await noDelay(() => saveData(name, 'price', `${base}/klines`, 'TESTUSDT', '1m', { fdData, dayStart: name, timeZone: TPE }))
            let files = csvs(path.join(fdData, name, 'price', '1m'))
            r[name] = Object.keys(files).map((n) => [n, files[n][0]])
        }
        return r
    },
    //分段起點: 自 2024-03-01(固定偏移+8)起每24小時一段共300段(跨美東之日光節約期間), 各請求之起點(由舊到新)與各分段檔之檔名
    saveDataStarts: async () => {
        setNow(at('2024-12-25T04:00:00Z'))
        await noDelay(() => saveData('LONG', 'price', `${base}/klines`, 'TESTUSDT', '30m', { fdData, dayStart: '2024-03-01', timeZone: 'Etc/GMT-8' }))
        return [reqs.map((v) => v[0]).reverse(), Object.keys(csvs(path.join(fdData, 'LONG', 'price', '30m')))]
    },
    //有缺根紀錄之舊段: 應有之根數依該段起訖(解析)計算, 已標註者之後不再請求
    saveDataMarked: async () => {
        setNow(at('2023-03-26T00:30:00Z'))
        missing = new Set([at('2023-03-25T16:30:00Z')])
        let opt = { fdData, dayStart: '2023-03-26', timeZone: TPE, noDataTimes: 1, timeNoData: 0 }
        await saveData('ETH', 'price', `${base}/klines`, 'TESTUSDT', '3m', opt)
        let r = await saveData('ETH', 'price', `${base}/klines`, 'TESTUSDT', '3m', opt)
        return r.items.map((v) => [v.tag, v.reason])
    },
    //合併: 2hr 自 1hr 合併, 起始日為各主機時區之切換日
    saveDataAggregate: async () => {
        let r = {}
        for (let [name, now] of [['2023-03-12', '2023-03-12T03:30:00Z'], ['2023-03-26', '2023-03-26T03:30:00Z']]) {
            setNow(at(now))
            let v = await saveData(name, 'price', `${base}/klines`, 'TESTUSDT', '2hr', { fdData, dayStart: name, timeZone: TPE, aggregateFrom: '1hr' })
            r[name] = [csvs(v.aggregate.fd), v.aggregate.segments, v.aggregate.missing.map((x) => x.time)]
        }
        return r
    },

    //定時同步之訊息所印之現在
    syncLogs: async () => {
        setNow(at('2023-03-11T18:30:00Z'))
        let si = globalThis.setInterval
        globalThis.setInterval = () => 1
        try {
            let opt = { fdData: path.join(fdData, 'sync'), dayStart: '2023-03-11', timeZone: TPE, timeRequestGap: 0, useShowLog: true }
            for (let [name, p] of [
                ['syncData', syncData('S', 'price', `${base}/klines`, 'TESTUSDT', { ...opt, interval: '1hr' })],
                ['syncFunding', syncFunding('S', 'funding', `${base}/funding`, 'TESTUSDT', opt)],
                ['syncMetrics', syncMetrics('S', 'metrics', `${base}/metrics`, 'TESTUSDT', opt)],
            ]) {
                p.run()
                p.stop()
                await waitLog(`${name} finish`)
            }
        }
        finally {
            globalThis.setInterval = si
        }
        return logs.filter((v) => v.indexOf(' run... ') > 0)
    },

    //Retry-After之asctime寫法為UTC, 不依主機時區
    retryAfterAsctime: async () => {
        setNow(at('2026-12-24T00:00:00Z'))
        script = [{ status: 429, body: {}, headers: { 'Retry-After': 'Thu Dec 24 00:00:50 2026' } }, { status: 200, body: [] }]
        let r = await requestKlines(`${base}/klines`, { symbol: 'TESTUSDT', startTime: 1, endTime: 2, interval: '1h', limit: 10 }, getFetchOpts({}), {})
        return [waits, r.kind, reqs.length]
    },
}

//目標時區出現兩次之時刻(秋季重複之一小時)之各站: 名稱 -> 執行; 「現在」固定於引數 now, 各站不另改
let NY = 'America/New_York'
let HAV = 'America/Havana'
let seasonSites = {

    //offset, 目標時區於現在之UTC偏移(小時), 供父行程斷言兩次執行確在不同季節
    offset: () => [NY, HAV].map((z) => new Intl.DateTimeFormat('en-US', { timeZone: z, timeZoneName: 'longOffset' }).format(new RealDate(Date.now())).slice(-9)),

    //美東 2023-11-05 01:00~02:00 出現兩次
    downloadData: async () => {
        await downloadData(`${base}/klines`, 'TESTUSDT', '2023-11-05T01:30:00', '2023-11-05T01:59:59', '1m', { timeZone: NY })
        return reqs
    },
    downloadFunding: async () => {
        await downloadFunding(`${base}/funding`, 'TESTUSDT', '2023-11-05T01:30:00', '2023-11-05T01:59:59', { timeZone: NY })
        return reqs
    },
    checkDataComplete: () => {
        let w = '2023-11-05T01:00:00'
        let c = `${w}, 1, 1, 1, 1, 1, ${w}, 1, 1, 1, 1`
        let tClose = at('2023-11-05T07:00:00Z') //出現兩次之時刻取較晚者, 不提早判為已收棒
        return [tClose, tClose - 1].map((mtimeMs) => checkDataComplete(c, { dataNum: 1, dataSec: 3600, mtimeMs, timeGrace: 0, timeZone: NY }).reason)
    },

    //哈瓦那 2023-11-05 與 2020-11-01 之 00:00~01:00 出現兩次: 分段之起點, 月檔該月之起點
    saveData: async () => {
        await noDelay(() => saveData('HAV', 'price', `${base}/klines`, 'TESTUSDT', '1day', { fdData, dayStart: '2023-11-05', timeZone: HAV, aggregateFrom: 'none' }))
        return reqs[reqs.length - 1][0]
    },
    funding: async () => {
        let row = { symbol: 'TESTUSDT', fundingTime: at('2020-11-01T04:00:00Z'), fundingRate: '0.0001', markPrice: '' }
        script = [{ status: 200, body: [row] }]
        let r = await saveFunding('HAV', 'funding', `${base}/funding`, 'TESTUSDT', { fdData, dayStart: '2020-11-01', timeZone: HAV })
        return [reqs[0][0], r.added, readFunding(fdData, 'HAV', 'funding', { timeZone: HAV }).map((v) => [v.time, v.timeMs])]
    },
}

let todo = nowSeason === undefined ? sites : seasonSites
let nowDef = at(nowSeason === undefined ? '2023-08-01T00:00:00Z' : nowSeason)
let out = {}
for (let k of Object.keys(todo)) {
    reqs = []
    waits = []
    logs = []
    script = []
    missing = new Set()
    setNow(nowDef)
    try {
        out[k] = await todo[k]()
    }
    catch (err) {
        out[k] = { threw: err.message }
    }
    out[k] = JSON.parse(JSON.stringify(out[k]))
}
console.log = logReal
server.closeAllConnections()
await new Promise((resolve) => server.close(resolve))
fs.rmSync(fdData, { recursive: true, force: true })
process.stdout.write(`RESULT ${JSON.stringify({ hostOffsets, out })}\n`)
process.exit(0)
