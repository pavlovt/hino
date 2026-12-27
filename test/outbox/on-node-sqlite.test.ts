// The tests of the outbox on `node:sqlite` in memory. `import` runs after `vi.hoisted`.
import { vi } from 'vitest'

vi.hoisted(() => {
  process.env.HINO_TEST_SQLITE = 'node:sqlite in memory'
})

import './outbox.test.js'
import './given-up.test.js'
