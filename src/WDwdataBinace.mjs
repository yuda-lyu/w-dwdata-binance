import downloadData from './downloadData.mjs'
import saveData from './saveData.mjs'
import syncData from './syncData.mjs'
import getIntervalPlan from './intervals.mjs'
import readGaps from './gaps.mjs'
import downloadFunding from './downloadFunding.mjs'
import saveFunding, { readFunding } from './saveFunding.mjs'
import syncFunding from './syncFunding.mjs'
import aggregateFunding from './aggregateFunding.mjs'


let WDwdataBinace = () => {
    let r = {
        downloadData,
        saveData,
        syncData,
        getIntervalPlan,
        readGaps,
        downloadFunding,
        saveFunding,
        syncFunding,
        readFunding,
        aggregateFunding,
    }
    return r
}


export default WDwdataBinace
