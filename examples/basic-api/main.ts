import { listen } from 'hino/node'
import { buildApp, Env } from './app.js'

const app = await buildApp()
await listen(app, { port: app.get(Env).PORT })
