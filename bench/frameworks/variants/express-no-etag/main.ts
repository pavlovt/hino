import { run } from '../../shared/run.js'

await run({ equal: () => import('./equal.js') })
