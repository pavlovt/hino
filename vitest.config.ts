import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { decorators } from './src/vite/index.js'

const src = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url))

export default defineConfig({
  plugins: [decorators()],
  resolve: {
    // The examples import `hino` as an application does. Same map as `paths` in tsconfig.json.
    alias: [
      { find: /^hino$/, replacement: src('index.ts') },
      { find: /^hino\/client\/manifest$/, replacement: src('client/manifest.ts') },
      { find: /^hino\/queue\/bullmq$/, replacement: src('queue/bullmq.ts') },
      { find: /^hino\/drizzle\/zod$/, replacement: src('drizzle/zod.ts') },
      { find: /^hino\/auth\/jwt$/, replacement: src('auth/jwt.ts') },
      { find: /^hino\/([\w-]+)$/, replacement: src('$1/index.ts') },
    ],
  },
  test: {
    // The first test of a file that starts the in-process database (PGlite) pays for loading
    // it, which takes more than the default five seconds on a busy CI runner.
    testTimeout: 20_000,
    // The starter's template is tested here too, against the source, so it cannot fall behind.
    include: ['test/**/*.test.ts', 'examples/**/*.test.ts', 'packages/create-hino/template/src/**/*.test.ts'],
  },
})
