// The browser tests of the store. It runs as it would in production, from its build, with a new
// database that the seed fills: run `pnpm --filter store build` first.
//
//   pnpm test:e2e:store
//   $env:BROWSER_CHANNEL = 'msedge'     with a browser that is installed, instead of Playwright's
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

const address = 'http://localhost:4500'

export default defineConfig({
  testDir: '.',
  testMatch: 'store.spec.ts',
  timeout: 60_000,
  // One after the other: the tests share one store, and one customer with one cart.
  workers: 1,
  use: { baseURL: address, channel: process.env.BROWSER_CHANNEL, trace: 'retain-on-failure' },
  webServer: {
    command: 'pnpm start',
    cwd: '../store',
    url: address,
    timeout: 60_000,
    env: {
      PORT: '4500',
      // SvelteKit's adapter-node: the address for its check of form submissions.
      ORIGIN: address,
      APP_URL: address,
      BETTER_AUTH_SECRET: 'only-for-the-browser-tests-0123456789',
      DEVELOPMENT: 'true',
      DATA_DIR: mkdtempSync(join(tmpdir(), 'store-e2e-')),
    },
  },
})
