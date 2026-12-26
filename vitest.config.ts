import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { decorators } from './src/vite/index.js'

const src = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url))

export default defineConfig({
  plugins: [decorators()],
  resolve: {
    // The examples import `hinojs` as an application does. Same map as `paths` in tsconfig.json.
    alias: [
      { find: /^hinojs$/, replacement: src('index.ts') },
      { find: /^hinojs\/client\/manifest$/, replacement: src('client/manifest.ts') },
      { find: /^hinojs\/queue\/bullmq$/, replacement: src('queue/bullmq.ts') },
      { find: /^hinojs\/drizzle\/zod$/, replacement: src('drizzle/zod.ts') },
      { find: /^hinojs\/drizzle\/factory$/, replacement: src('drizzle/factory.ts') },
      { find: /^hinojs\/auth\/jwt$/, replacement: src('auth/jwt.ts') },
      { find: /^hinojs\/cloudflare\/objects$/, replacement: src('cloudflare/objects.ts') },
      { find: /^hinojs\/storage\/s3$/, replacement: src('storage/s3.ts') },
      { find: /^hinojs\/mail\/smtp$/, replacement: src('mail/smtp.ts') },
      { find: /^hinojs\/([\w-]+)$/, replacement: src('$1/index.ts') },
    ],
  },
  test: {
    // `graphql` has a CommonJS and an ES build and no `exports`. Vite gives a test the ES one and
    // Node gives `@hono/graphql-server` the other, and graphql refuses a schema of its other copy.
    // Inlined, the middleware gets Vite's.
    server: { deps: { inline: ['@hono/graphql-server'] } },
    // The first test of a file that starts the in-process database (PGlite) pays for loading
    // it, which takes more than the default five seconds on a busy CI runner.
    testTimeout: 20_000,
    // The starter's template is tested here too, against the source, so it cannot fall behind.
    include: [
      'test/**/*.test.ts',
      'examples/**/*.test.ts',
      // Not the hidden tests of the tasks, which eval/test/ runs.
      'eval/test/**/*.test.ts',
      'packages/create-hinojs/template/src/**/*.test.ts',
    ],
    // `pnpm test:coverage`. Only the library is measured, not the tests and the examples.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // These run on workerd, where `pnpm test:workers` tests them and v8 here cannot count.
      exclude: ['src/cloudflare/{objects,r2,socket-object,stores}.ts'],
      reporter: ['text', 'html', 'json-summary'],
      // A little under what a run without Redis and PostgreSQL measures, where the tests of
      // `hinojs/queue/bullmq` are skipped. Raise them as the coverage grows; they only stop a fall.
      thresholds: { lines: 97, statements: 96, functions: 96, branches: 90 },
    },
  },
})
