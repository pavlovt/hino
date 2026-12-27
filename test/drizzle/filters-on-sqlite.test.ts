// The tests of the filters on `node:sqlite` in memory. `import` runs after `vi.hoisted`.
import { vi } from 'vitest'

vi.hoisted(() => {
  process.env.HINO_TEST_SQLITE = 'node:sqlite in memory'
})

import './filters.test.js'
