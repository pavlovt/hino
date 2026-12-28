// The tests of the repository on `node:sqlite` in memory. `import` runs after `vi.hoisted`.
import { vi } from 'vitest'

vi.hoisted(() => {
  process.env.HINO_TEST_SQLITE = 'node:sqlite in memory'
})

import './repository.test.js'
import './additions.test.js'
import './order.test.js'
