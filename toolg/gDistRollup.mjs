import rollupFiles from 'w-package-tools/src/rollupFiles.mjs'
import getFiles from 'w-package-tools/src/getFiles.mjs'


let fdSrc = './src'
let fdTar = './dist'


rollupFiles({
    fns: 'WDwdataBinance.mjs',
    fdSrc,
    fdTar,
    // nameDistType: 'kebabCase',
    hookNameDist: () => {
        return 'w-dwdata-binance'
    },
    globals: {
        'path': 'path',
        'fs': 'fs',
        'zlib': 'zlib',
    },
    external: [
        'path',
        'fs',
        'zlib',
    ],
})

