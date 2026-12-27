// Every request under /api goes to Hino, better-auth's routes included.
import { defineHandler } from 'nuxt/server'
import { tracker } from 'tracker-api'

export default defineHandler(async ({ req }) => {
  // With a body, `req` is Nuxt's stand-in for a Request, and `new Request(req)` refuses it. Hino does that
  // to limit the size of a body, so it gets a real one, made from the parts. The signal tells it when the
  // visitor has left, which ends a live stream.
  const { method, headers, body, signal } = req
  const request = body ? new Request(req.url, { method, headers, body, signal, duplex: 'half' } as RequestInit) : req
  return (await tracker()).fetch(request)
})
