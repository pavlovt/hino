import { listen } from 'hino/node'
import { createExampleApp, Env } from './app.js'

const app = await createExampleApp()
await listen(app, { port: app.get(Env).PORT })
