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
      { find: /^hino\/([\w-]+)$/, replacement: src('$1/index.ts') },
    ],
  },
  test: {
    include: ['test/**/*.test.ts', 'examples/**/*.test.ts'],
  },
})
