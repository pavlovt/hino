// The browser tests of the stores. Each runs as it would in production, from its build, with a new
// database that the seed fills: run `pnpm --filter store --filter store-react --filter store-angular build` first.
//
//   pnpm test:e2e:store
//   pnpm test:e2e:store --project=store-react
//   $env:BROWSER_CHANNEL = 'msedge'     with a browser that is installed, instead of Playwright's
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

/** A store on a port of its own. `folder` holds the app, which `pnpm start` runs. */
function server(folder: string, port: number) {
  const address = `http://localhost:${port}`
  return {
    command: 'pnpm start',
    cwd: `../${folder}`,
    url: address,
    timeout: 60_000,
    env: {
      PORT: String(port),
      // SvelteKit's adapter-node: the address for its check of form submissions.
      ORIGIN: address,
      APP_URL: address,
      BETTER_AUTH_SECRET: 'only-for-the-browser-tests-0123456789',
      DEVELOPMENT: 'true',
      DATA_DIR: mkdtempSync(join(tmpdir(), `${folder}-e2e-`)),
    },
  }
}

/** The sessions are kept in `outputDir`, and belong to one database: each project has a folder of its own. */
const project = (name: string, port: number, testDir = '.', testMatch = 'store.spec.ts') => ({
  name,
  testDir,
  testMatch,
  outputDir: `test-results/${name}`,
  use: { baseURL: `http://localhost:${port}` },
})

export default defineConfig({
  timeout: 60_000,
  // One after the other: the tests share one store, and one customer with one cart.
  workers: 1,
  use: { channel: process.env.BROWSER_CHANNEL, trace: 'retain-on-failure' },
  projects: [
    project('store', 4500),
    project('store-react', 4501),
    // What is only the React app's: its requests, its admin's forms, and what is kept of a visitor who left. A database of
    // its own.
    project('store-react-resources', 4502, './store-react', '*.spec.ts'),
    project('store-angular', 4505),
    // The same specs as for React, which say nothing of the framework.
    project('store-angular-resources', 4506, './store-react', '*.spec.ts'),
    // Its own database: the store lets one address sign in and up a few times a minute only.
    project('store-angular-review', 4507, './store-angular', '*.spec.ts'),
  ],
  webServer: [server('store', 4500), server('store-react', 4501), server('store-react', 4502), server('store-angular', 4505), server('store-angular', 4506), server('store-angular', 4507)],
})
