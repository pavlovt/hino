// Part of the build: writes the list of routes that the typed client needs.
import { writeFileSync } from 'node:fs'
import { createApp } from 'hinojs'
import { createClientManifest } from 'hinojs/client/manifest'
import { memoryDatabase } from 'hinojs/drizzle'
import { memoryStorage, storage } from 'hinojs/storage'
import { api } from './api.js'
import { options } from './app.js'
import { Env } from './config.js'
import { Database } from './database.js'

const app = await createApp({
  ...options,
  // Nothing is stored: only the routes are of interest.
  providers: [
    await memoryDatabase(Database),
    { provide: Env, useValue: { BETTER_AUTH_SECRET: 'x'.repeat(32), APP_URL: 'http://localhost' } },
  ],
  plugins: [...options.plugins, storage({ adapter: memoryStorage() })],
  serve: false,
  logger: false,
})
const manifest = `${JSON.stringify(createClientManifest(app, api), null, 2)}\n`
await app.close()
for (const folder of ['dist', 'src']) writeFileSync(`${folder}/manifest.json`, manifest)
