// The tests of the repository on libSQL in a file. `import` runs after `vi.hoisted`.
import { vi } from 'vitest'

vi.hoisted(() => {
  process.env.HINO_TEST_SQLITE = 'libSQL in a file'
})

import './repository.test.js'
import './additions.test.js'
import './order.test.js'
