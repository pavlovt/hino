// The same test for the five web apps, and a short one for the checks of `tracker-client` in Vue and in Angular. Each runs as it
// would in production, from its build, with an empty database of its own: run `pnpm build` first.
//
//   pnpm test:e2e                       all of them
//   pnpm test:e2e --project=nuxt        one
//   $env:BROWSER_CHANNEL = 'msedge'     with a browser that is installed, instead of Playwright's
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

const apps = { nextjs: 4101, sveltekit: 4102, nuxt: 4103, angular: 4104, react: 4105, 'tracker-vue': 4106, 'tracker-angular': 4107 }
/** The thin checks: the sign-in and the board, and no other page. */
const checks = ['tracker-vue', 'tracker-angular']
const wanted = process.argv.flatMap((arg, i, all) => (arg === '--project' ? (all[i + 1] ?? []) : (/^--project=(.+)/.exec(arg)?.[1] ?? [])))
const chosen = Object.entries(apps).filter(([name]) => wanted.length === 0 || wanted.includes(name))

export default defineConfig({
  testDir: '.',
  // The store has a config of its own: playwright.store.config.ts.
  timeout: 60_000,
  workers: 3,
  use: { channel: process.env.BROWSER_CHANNEL, trace: 'retain-on-failure' },
  projects: Object.entries(apps).map(([name, port]) => ({
    name,
    testMatch: checks.includes(name) ? ['live.spec.ts'] : [
      'tracker.spec.ts',
      'back.spec.ts',
      // Not React: its browser calls the API itself, so a renewed cookie reaches it with no server between.
      ...(name === 'react' ? [] : ['session.spec.ts']),
      // These keep who is signed in. Angular has tests of its own besides: whose answer its client keeps, and
      // what a failure does.
      ...(['nuxt', 'angular', 'react'].includes(name) ? ['accounts.spec.ts'] : []),
      ...(name === 'angular' ? ['angular.spec.ts', 'failing.spec.ts'] : []),
    ],
    use: { baseURL: `http://localhost:${port}` },
  })),
  webServer: chosen.map(([name, port]) => ({
    command: 'pnpm start',
    cwd: `../${name}`,
    // Where one process has the API and only files beside it, the files answer before the database is ready.
    url: `http://localhost:${port}${name === 'react' || checks.includes(name) ? '/api/me' : '/sign-in'}`,
    timeout: 120_000,
    env: {
      PORT: String(port),
      // SvelteKit's adapter-node: the address for its check of form submissions, and its body limit.
      ORIGIN: `http://localhost:${port}`,
      BODY_SIZE_LIMIT: '6M',
      APP_URL: `http://localhost:${port}`,
      BETTER_AUTH_SECRET: 'only-for-the-browser-tests-0123456789',
      DATA_DIR: mkdtempSync(join(tmpdir(), `tracker-${name}-`)),
    },
  })),
})
