import maskDiagText from 'wsemi/src/maskDiagText.mjs'


//SELF_PARAMS, 本套件自組之查詢參數名稱(K線之各段與資金費率之各頁), 訊息中照常顯示其值; 套件組查詢參數之處新增名稱時須列入
let SELF_PARAMS = ['symbol', 'interval', 'startTime', 'endTime', 'limit']


//inQuery, 命中處是否在查詢字串(第一個'?'起)
let inQuery = (m) => {
    let i = m.input.indexOf('?')
    return i >= 0 && m.index >= i
}


//QUERY_PATTERNS, 宣告給maskDiagText之樣式, 作用於查詢字串以'?'、'&'、';'分隔之各段;
//端點自帶之參數名稱無法列舉(token、apiKey、signature、key等, 大小寫與百分比編碼不一), 故名稱未列於SELF_PARAMS者一律遮罩
let QUERY_PATTERNS = [
    //名稱=值: 名稱不恰為SELF_PARAMS之一者遮其值(群組2)
    {
        re: /[?&;]([^=&;?#]*)=([^&;?#]+)/g,
        group: 2,
        when: (m) => inQuery(m) && !SELF_PARAMS.includes(m[1]),
    },
    //沒有值之段(沒有'=', 或'='之後只有'=', 例如整段即權杖而帶base64之補位): 整段遮罩(群組1)
    {
        re: /[?&;]([^=&;?#]+=*)(?=[&;?#]|$)/g,
        group: 1,
        when: inQuery,
    },
]


/**
 * 寫入console之請求網址之遮罩(內部使用)：以wsemi之maskDiagText遮罩網址帳密與憑證鍵值對(其內建樣式)，查詢字串中本套件自組之參數(symbol、interval、startTime、endTime、limit)以外之各值亦以***取代(參數名稱保留)，沒有值之段(沒有'='，或'='之後只有'=')整段以***取代；協定、主機與路徑照常顯示。
 *
 * @function maskRequestUrl
 * @param {String} url - 請求網址(空字串原樣回傳)
 * @returns {String} 回傳遮罩後之網址
 * @example
 *
 * console.log(maskRequestUrl('https://example.com/api/v3/klines?apiKey=abc&symbol=BTCUSDT&limit=1000'))
 * // => 'https://example.com/api/v3/klines?apiKey=***&symbol=BTCUSDT&limit=1000'
 *
 */
let maskRequestUrl = (url) => maskDiagText(url, [], { patterns: QUERY_PATTERNS })


export default maskRequestUrl
