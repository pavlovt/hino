import { listen } from 'hino/node'
import { buildApp } from './app.js'

await listen(await buildApp(), { port: 3000 })
