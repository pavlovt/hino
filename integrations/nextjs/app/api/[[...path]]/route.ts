// Every request under /api goes to Hino, better-auth's routes included.
import { tracker } from 'tracker-api'

async function handler(request: Request) {
  const response = await (await tracker()).fetch(request)
  if (response.headers.has('cache-control')) return response
  // An answer is for the one who asked. Not `no-store`: torioki would keep nothing either.
  const own = new Response(response.body, response)
  own.headers.set('cache-control', 'private, no-cache')
  return own
}

export { handler as DELETE, handler as GET, handler as PATCH, handler as POST, handler as PUT }
