// The tests of the repository on libSQL in memory. `import` runs after `vi.hoisted`.
import { vi } from 'vitest'

vi.hoisted(() => {
  process.env.HINO_TEST_SQLITE = 'libSQL in memory'
})

import './repository.test.js'
import './additions.test.js'
import './order.test.js'
