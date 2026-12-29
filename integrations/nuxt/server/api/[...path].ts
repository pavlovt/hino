// Every request under /api goes to Hino, better-auth's routes included.
import { defineHandler } from 'nuxt/server'
import { tracker } from 'tracker-api'

export default defineHandler(async (event) => {
  const response = await (await tracker()).fetch(event.req)
  if (response.headers.has('cache-control')) return response
  // An answer is for the one who asked. Not `no-store`: torioki would keep nothing either.
  const own = new Response(response.body, response)
  own.headers.set('cache-control', 'private, no-cache')
  return own
})
