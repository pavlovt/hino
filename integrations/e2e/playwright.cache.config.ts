// What the cache of torioki saves, in the four web apps that have it. They run from their builds, as
// for playwright.config.ts, on ports of their own: run `pnpm build` first.
//
//   pnpm test:e2e:cache                       all four
//   pnpm test:e2e:cache --project nuxt        one
//   $env:BROWSER_CHANNEL = 'msedge'           with a browser that is installed, instead of Playwright's
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

const apps = { nextjs: 4111, nuxt: 4113, angular: 4114, react: 4115 }
const wanted = process.argv.flatMap((arg, i, all) => (arg === '--project' ? (all[i + 1] ?? []) : (/^--project=(.+)/.exec(arg)?.[1] ?? [])))
const chosen = Object.entries(apps).filter(([name]) => wanted.length === 0 || wanted.includes(name))

export default defineConfig({
  testDir: '.',
  testMatch: 'cache.spec.ts',
  timeout: 60_000,
  workers: 2,
  use: { channel: process.env.BROWSER_CHANNEL, trace: 'retain-on-failure' },
  projects: Object.entries(apps).map(([name, port]) => ({
    name,
    use: { baseURL: `http://localhost:${port}` },
  })),
  webServer: chosen.map(([name, port]) => ({
    command: 'pnpm start',
    cwd: `../${name}`,
    url: `http://localhost:${port}${name === 'react' ? '/api/me' : '/sign-in'}`,
    timeout: 120_000,
    env: {
      PORT: String(port),
      APP_URL: `http://localhost:${port}`,
      BETTER_AUTH_SECRET: 'only-for-the-browser-tests-0123456789',
      DATA_DIR: mkdtempSync(join(tmpdir(), `tracker-cache-${name}-`)),
    },
  })),
})
