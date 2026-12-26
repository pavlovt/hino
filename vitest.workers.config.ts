import { defineConfig } from 'vitest/config'
import { decorators } from './src/vite/index.js'

// `pnpm test:workers`: what runs on workerd, the runtime of Cloudflare Workers. No account is needed.
// The tests are in Node, and wrangler builds the Workers as it does for a deployment.
export default defineConfig({
  plugins: [decorators()],
  // One after the other: each file starts a runtime of its own, and some tests are about time.
  test: { include: ['test/**/*.workers.ts'], testTimeout: 20_000, fileParallelism: false },
})
