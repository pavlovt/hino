// The browser tests of the stores. Each runs as it would in production, from its build, with a new
// database that the seed fills: run `pnpm --filter store --filter store-react --filter store-vue --filter store-angular build`
// first.
//
//   pnpm test:e2e:store
//   pnpm test:e2e:store --project=store-vue --project=store-vue-resources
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
const project = (name: string, port: number, testMatch = ['store.spec.ts', 'store-back.spec.ts']) => ({
  name,
  testMatch,
  outputDir: `test-results/${name}`,
  use: { baseURL: `http://localhost:${port}` },
})

// The stores that fetch in the browser. Besides the tests of every store they share those of their requests, their admin's
// forms, and what is kept of a visitor who left, which run on a server with a database of its own.
const spas = ['store-react', 'store-vue', 'store-angular']
const stores = [
  { name: 'store', folder: 'store', port: 4500 },
  ...spas.flatMap((folder, i) => [
    { name: folder, folder, port: 4501 + 2 * i },
    { name: `${folder}-resources`, folder, port: 4502 + 2 * i },
  ]),
]

export default defineConfig({
  timeout: 60_000,
  // One after the other: the tests share one store, and one customer with one cart.
  workers: 1,
  use: { channel: process.env.BROWSER_CHANNEL, trace: 'retain-on-failure' },
  projects: stores.map(({ name, port }) =>
    name.endsWith('-resources')
      ? project(name, port, ['store-react/*.spec.ts', 'store-spa/*.spec.ts'])
      : project(name, port),
  ),
  webServer: stores.map(({ folder, port }) => server(folder, port)),
})
