import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'


//規格: sgud/rule/rulebook.md W41(時刻與牆鐘字串之互轉一律經 src/timeZone.mjs, 結果不受執行主機之時區與其日光節約影響, 亦不隨執行之季節而異)、W34(分段起點)、W13(Retry-After 之 asctime 寫法為 UTC)
//做法: 每個主機時區起一個子行程(env.TZ 指定, 先斷言偏移確已生效), 以同一組固定輸入逐站執行(tools/hostTzChild.mjs), 各站之結果須等於以固定偏移算術得出之期望值;
//      輸入取自各主機時區切換之時段(修前以 dayjs 之時區外掛經主機本地時間中轉, 於該時段差1小時), 並各含一般時刻為對照;
//      執行之季節: 另起兩個子行程, 「現在」分別固定於冬季與夏季, 以目標時區出現兩次之時刻逐站執行, 兩者須相同且取較早者
//全程只連本機假交易所; 子行程之暫存於 test/_tmp/api-hostTimeZone/

let fdRoot = path.resolve('./test/_tmp/api-hostTimeZone')
let child = path.resolve('./test/tools/hostTzChild.mjs')
let srcDir = path.resolve('./src')
let M = 60 * 1000
let H = 60 * M

//主機時區與其於2023年1月、7月之 getTimezoneOffset(分鐘; 西為正)
let HOSTS = [
    ['UTC', [0, 0]],
    ['Asia/Taipei', [-480, -480]],
    ['America/New_York', [300, 240]], //2023-03-12 02:00 起跳過1小時
    ['America/Havana', [300, 240]], //2023-03-12 00:00 起跳過1小時
    ['Europe/London', [0, -60]], //標準偏移為0; 2023-03-26 與 2023-10-29 切換
    ['Africa/Casablanca', [-60, -60]], //2008-06-01 00:00 起跳過1小時, 其前之偏移為0
    ['Pacific/Kiritimati', [-840, -840]], //1994-12-31 整日不存在
]

//at, UTC時刻之毫秒; tpe, 毫秒轉台北(固定+8)之牆鐘字串; tag, 其14位數字
let at = (iso) => Date.parse(iso)
let tpe = (ms) => new Date(ms + 8 * H).toISOString().slice(0, 19)
let tag = (s) => s.replace(/[-T:]/g, '')

//run, 起一個子行程並取得其 RESULT; now 給了者為固定之「現在」(跑季節之各站); 逾時 60 秒即終止(單案不得懸置)
let run = (host, id, now) => new Promise((resolve, reject) => {
    let p = spawn(process.execPath, [child, srcDir, path.join(fdRoot, `h${id}`), ...(now === undefined ? [] : [now])], {
        env: { ...process.env, TZ: host },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    p.stdout.on('data', (b) => {
        out += b
    })
    p.stderr.on('data', (b) => {
        err += b
    })
    let tm = setTimeout(() => {
        p.kill()
    }, 60000)
    p.on('close', () => {
        clearTimeout(tm)
        let m = /^RESULT (.*)$/m.exec(out)
        if (!m) {
            reject(new Error(`子行程無結果(${host}): ${err.slice(0, 300)}`))
            return
        }
        resolve(JSON.parse(m[1]))
    })
})


describe('api-hostTimeZone', function() {
    this.timeout(170000)

    let results = {}

    //seasons, 「現在」固定於目標時區之標準時間(冬)與日光節約時間(夏)各一次之結果
    let seasons = {}

    //same, 某站於各主機時區之結果皆為 exp; 一次列出全部不符之主機
    let same = (site, exp) => {
        let bad = {}
        for (let [host] of HOSTS) {
            let got = results[host].out[site]
            if (JSON.stringify(got) !== JSON.stringify(exp)) {
                bad[host] = got
            }
        }
        assert.deepStrictEqual(bad, {}, `${site}: 期望 ${JSON.stringify(exp).slice(0, 400)}, 不符之主機時區 ${JSON.stringify(bad).slice(0, 800)}`)
    }

    before(async function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
        let next = 0
        let worker = async () => {
            while (next < HOSTS.length) {
                let i = next++
                results[HOSTS[i][0]] = await run(HOSTS[i][0], i)
            }
        }
        await Promise.all([worker(), worker()])
        for (let [k, now] of [['winter', '2024-01-15T00:00:00Z'], ['summer', '2024-07-15T00:00:00Z']]) {
            seasons[k] = (await run('UTC', k, now)).out
        }
        for (let [host, offs] of HOSTS) {
            assert.deepStrictEqual(results[host].hostOffsets, offs, `前提: 主機時區 ${host} 未生效(env.TZ 未傳到)`)
        }
    })

    after(function() {
        fs.rmSync(fdRoot, { recursive: true, force: true })
        try {
            let fdTmp = path.dirname(fdRoot)
            if (fs.existsSync(fdTmp) && fs.readdirSync(fdTmp).length === 0) {
                fs.rmdirSync(fdTmp)
            }
        }
        catch (err) {
            if (err.code !== 'ENOTEMPTY' && err.code !== 'ENOENT') {
                throw err
            }
        }
    })

    //INSTANTS, 同 tools/hostTzChild.mjs: 台北牆鐘落在 America/Havana、America/New_York、Europe/London 跳過之一小時內者, 與一般時刻
    let INSTANTS = ['2023-03-11T16:30:00Z', '2023-03-11T18:30:00Z', '2023-03-25T17:30:00Z', '2023-07-01T00:30:00Z'].map(at)
    let WALLS = ['2023-03-12T00:30:00', '2023-03-12T02:30:00', '2023-03-26T01:30:00', '2023-07-01T08:30:00']

    it('HT1 資金費率與metrics各筆之時間、月檔各列之時間字串, 於各主機時區皆為目標時區之牆鐘', function() {
        //W41: 毫秒轉牆鐘字串
        assert.deepStrictEqual(INSTANTS.map(tpe), WALLS, '期望值自證')
        for (let site of ['toFundingRecord', 'toMetricsRecord', 'fundingLine', 'metricsLine']) {
            same(site, WALLS)
        }
    })

    it('HT2 資金費率與metrics之彙整, 各根之時間於各主機時區皆為目標時區之牆鐘', function() {
        //W41
        let exp = INSTANTS.map((t) => tpe(Math.floor(t / H) * H))
        assert.deepStrictEqual(exp, WALLS.map((v) => `${v.slice(0, 13)}:00:00`), '期望值自證')
        same('aggregateFunding', exp)
        same('aggregateMetrics', exp)
    })

    it('HT3 月檔之分月與月之起訖於各主機時區相同', function() {
        //W41: 台北 1994-12-31T05:00 屬12月(Pacific/Kiritimati 無此日); 台北 2008年6月之起訖(Africa/Casablanca 於該月1日切換)
        assert.strictEqual(tpe(at('1994-12-30T21:00:00Z')), '1994-12-31T05:00:00')
        same('monthTagOf', '19941201000000')
        same('monthBounds', { startMs: at('2008-05-31T16:00:00Z'), endMs: at('2008-06-30T16:00:00Z') })
    })

    it('HT4 分段檔之完整判定與各列開盤時刻之解析於各主機時區相同', function() {
        //W41: 牆鐘字串轉毫秒; 擷取時刻恰為名目收棒者完整, 早1毫秒者未收棒
        same('checkDataComplete', [['', 'beforeClose'], ['', 'beforeClose']])
        same('readCsvOpens', ['2023-03-25T16:00:00Z', '2023-03-25T21:00:00Z', '2023-06-30T21:00:00Z'].map(at))
    })

    it('HT5 缺根紀錄檔之範圍於各主機時區皆讀得且落於同一時刻', function() {
        //W41: from、to 之解析(任一偏1小時即整檔不合格而視為無紀錄)
        same('readGaps', [[['2023-03-26T00:57:00', '2023-03-26T01:00:00']], true])
    })

    it('HT6 downloadData: 請求之起訖、各列之開始時間與截至現在之結束時間於各主機時區相同', function() {
        //W41
        same('downloadData', {
            reqs: [[at('2023-03-11T16:00:00Z'), at('2023-03-11T18:59:59Z')], [at('2023-03-25T21:00:00Z'), at('2023-03-25T21:59:59Z')]],
            rows: [['2023-03-12T00:00:00', '2023-03-12T00:59:59'], ['2023-03-12T01:00:00', '2023-03-12T01:59:59'], ['2023-03-12T02:00:00', '2023-03-12T02:30:00']],
        })
    })

    it('HT7 downloadFunding 與 downloadMetrics: 請求之起訖(日檔為請求之各UTC日)於各主機時區相同', function() {
        //W41: 訖含該秒(加999毫秒)
        same('downloadFunding', [[at('2023-03-25T21:00:00Z'), at('2023-03-25T22:00:00Z') + 999]])
        same('downloadMetrics', ['2023-03-25', '2023-03-26', '2023-03-25'])
    })

    it('HT8 saveFunding 與 saveMetrics: 首次之起點(dayStart 之 00:00)於各主機時區相同', function() {
        //W41: Etc/GMT+5 之 2023-10-29T00:00 為 05:00Z(Europe/London 於同日 01:00Z 切換)
        same('saveFunding', ['2023-10-29T00:00:00', [at('2023-10-29T05:00:00Z')]])
        same('saveMetrics', '2023-10-29T00:00:00')
    })

    it('HT9 saveData 直接下載: 分段檔之檔名、各列之時間、缺根紀錄與最末分段於各主機時區相同', function() {
        //W41、W4: 起始日 2023-03-12(台北)、現在 03:30: 四段各一檔, 02:30 之根缺; 台北 03:30 為最末分段
        let t0 = at('2023-03-11T16:00:00Z')
        let gap = at('2023-03-11T18:30:00Z')
        let segs = [0, 1, 2, 3].map((k) => t0 + k * H)
        same('saveData', {
            files: segs.map((s, k) => [`${tag(tpe(s))}.csv`, [60, 60, 59, 31][k], `${tpe(s)} ${s / M}`, k === 3 ? `${tpe(s + 30 * M)} ${s / M + 30}` : `${tpe(s + 59 * M)} ${s / M + 59}`]),
            gaps: [[tag(tpe(segs[2])), tpe(gap)]],
            items: segs.slice().reverse().map((s) => [tag(tpe(s)), tpe(s), tpe(s + H - 1000)]),
        })
    })

    it('HT9b saveData 直接下載: 1m 之各分段於各主機時區皆一段一檔, 檔名與首列為該段之起點(不得有兩段寫到同一檔)', function() {
        //W41: 修前主機 America/New_York 於台北 2023-03-12 之 14:00 與 15:00 兩段寫到同一檔(20230312150000), 2023-11-05 之 01:00 與 02:00 兩段亦然(20231105010000)
        let exp = {}
        for (let [day, n] of [['2023-03-12', 16], ['2023-11-05', 4]]) {
            let t0 = at(`${day}T00:00:00+08:00`)
            exp[day] = Array.from({ length: n }, (v, k) => [`${tag(tpe(t0 + k * H))}.csv`, `${tpe(t0 + k * H)} ${(t0 + k * H) / M}`])
        }
        assert.strictEqual(exp['2023-03-12'][15][0], '20230312150000.csv', '期望值自證')
        same('saveDataHours', exp)
    })

    it('HT10 saveData: 有已標註缺根之舊段, 應有之根數於各主機時區相同(第二次執行只請求最末分段)', function() {
        //W41: 該段起訖之解析; 起訖跨過主機切換處時, 修前應有根數多算1小時之根而每次重抓
        same('saveDataMarked', [['20230326060000', 'latest']])
    })

    it('HT11 saveData 合併: 合併檔之檔名與各根之時間、開盤價於各主機時區相同, 無缺根', function() {
        //W41: 基底之解析、合併分段之檔名與各根時間之格式化; 台北 11:30 時 2hr 已收棒者為 00~08 時共5根
        let exp = {}
        for (let day of ['2023-03-12', '2023-03-26']) {
            let t0 = at(`${day}T00:00:00+08:00`)
            let rows = [0, 1, 2, 3, 4].map((k) => `${tpe(t0 + k * 2 * H)} ${(t0 + k * 2 * H) / M}`)
            exp[day] = [{ [`${tag(day)}000000.csv`]: rows }, [{ tag: `${tag(day)}000000`, n: 5 }], [tpe(t0 + 10 * H)]]
        }
        same('saveDataAggregate', exp)
    })

    it('HT12 定時同步之訊息所印之現在於各主機時區相同', function() {
        //W41
        same('syncLogs', ['syncData', 'syncFunding', 'syncMetrics'].map((n) => `${n} run... 2023-03-12T02:30:00`))
    })

    it('HT13 Retry-After 之 asctime 寫法(未帶時區, 依文法為 UTC)於各主機時區皆等待至該時刻', function() {
        //W13: 現在 00:00:00Z, 標頭為 00:00:50(UTC)
        same('retryAfterAsctime', [[50000], 'ok', 2])
    })

    it('HT14 saveData 之分段起點: 固定偏移之目標時區自 2024-03-01 起每24小時一段共300段, 各段之起點等於以毫秒累加所得者, 檔名於各主機時區逐一相同', function() {
        //W34、W41: 修前以主機時區之日期物件加時數, 主機 America/New_York 於日光節約期間之238段晚1小時
        let t0 = at('2024-03-01T00:00:00+08:00')
        let starts = Array.from({ length: 300 }, (v, k) => t0 + k * 24 * H)
        assert.deepStrictEqual([tpe(starts[299]), results['America/New_York'].hostOffsets], ['2024-12-25T00:00:00', [300, 240]], '期望值自證: 期間跨主機之日光節約')
        same('saveDataStarts', [starts, starts.map((v) => `${tag(tpe(v))}.csv`)])
    })

    it('HT15 目標時區出現兩次之時刻(秋季重複之一小時)之取法不隨執行季節而異: 起訖與檔名取較早者, 分段檔末列之收棒取較晚者', function() {
        //W41: 美東 2023-11-05 01:30 為 05:30Z 與 06:30Z; 哈瓦那 2023-11-05 與 2020-11-01 之 00:00 為 04:00Z 與 05:00Z
        assert.deepStrictEqual([seasons.winter.offset, seasons.summer.offset], [['GMT-05:00', 'GMT-05:00'], ['GMT-04:00', 'GMT-04:00']], '前提: 兩次執行於目標時區為不同季節')
        let exp = {
            downloadData: [[at('2023-11-05T05:30:00Z'), at('2023-11-05T05:59:59Z')]],
            downloadFunding: [[at('2023-11-05T05:30:00Z'), at('2023-11-05T05:59:59Z') + 999]], //訖含該秒
            checkDataComplete: ['', 'beforeClose'], //末列 01:00 之名目收棒取較晚者, 為 07:00Z
            saveData: at('2023-11-05T04:00:00Z'),
            funding: [at('2020-11-01T04:00:00Z'), 1, [['2020-11-01T00:00:00', at('2020-11-01T04:00:00Z')]]], //該月起點之筆屬該月檔, 讀回時合格
        }
        for (let k of ['winter', 'summer']) {
            let { offset, ...got } = seasons[k]
            assert.deepStrictEqual(got, exp, k)
        }
    })

})
