// The tests of the outbox on libSQL in a file. `import` runs after `vi.hoisted`.
import { vi } from 'vitest'

vi.hoisted(() => {
  process.env.HINO_TEST_SQLITE = 'libSQL in a file'
})

import './outbox.test.js'
import './given-up.test.js'
