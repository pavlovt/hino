import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from 'hinojs'
import { listen } from 'hinojs/node'
import { options } from './app.js'

const app = await createApp(options(process.env.UPLOADS ?? join(tmpdir(), 'hino-uploads')))

await listen(app, { port: Number(process.env.PORT ?? 3000) })
