import downloadData from './downloadData.mjs'
import saveData from './saveData.mjs'
import syncData from './syncData.mjs'
import getIntervalPlan from './intervals.mjs'
import readGaps from './gaps.mjs'
import downloadFunding from './downloadFunding.mjs'
import saveFunding, { readFunding } from './saveFunding.mjs'
import syncFunding from './syncFunding.mjs'
import aggregateFunding from './aggregateFunding.mjs'
import downloadMetrics from './downloadMetrics.mjs'
import saveMetrics, { readMetrics } from './saveMetrics.mjs'
import syncMetrics from './syncMetrics.mjs'
import aggregateMetrics from './aggregateMetrics.mjs'


let WDwdataBinance = () => {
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
        downloadMetrics,
        saveMetrics,
        syncMetrics,
        readMetrics,
        aggregateMetrics,
    }
    return r
}


export default WDwdataBinance
