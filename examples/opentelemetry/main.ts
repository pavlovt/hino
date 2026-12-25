// First, so that the SDK is there when the app boots.
import './telemetry.js'
import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

await listen(await buildApp(), { port: Number(process.env.PORT ?? 3000) })
