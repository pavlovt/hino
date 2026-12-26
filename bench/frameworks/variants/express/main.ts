import { run } from '../../shared/run.js'

await run({ bare: () => import('./bare.js'), equal: () => import('./equal.js') })
