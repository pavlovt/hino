import { listen } from 'hinojs/node'
import { buildApp, type Send } from './app.js'

const url = process.env.BANK_URL
let calls = 0

/** Stands for the bank without a BANK_URL: every second call finds it away. */
const moody: Send = async (path) => {
  calls++
  if (calls % 2 === 1) return new Response(null, { status: 503 })
  return Response.json({ currency: path.split('/').at(-1), rate: 1.95583 })
}

const app = await buildApp(url ? (path, init) => fetch(new URL(path, url), init) : moody)
await listen(app, { port: Number(process.env.PORT ?? 3000) })
