import isenum from 'wsemi/src/isenum.mjs'


/**
 * K線之數值是否合格(內部使用；下載之回應與合併之基底共用之單一判定)：有限之數字，或十進位之數字字串(可帶正負號、小數點、科學記號，如'1e-7'、'0E-8')；前後帶空白或換行者、其他進位之寫法('0x10')、超出倍精度可表示之範圍者('1e400')不合格。
 *
 * @function isKlineNum
 * @param {*} v - 輸入值
 * @returns {Boolean} 回傳是否合格
 */
let isKlineNum = (v) => isenum(v) && (typeof v !== 'string' || v === v.trim())


export default isKlineNum
