// better-auth renews a session once a day, with a new cookie in the answer to whichever request comes first. The
// API is asked for the pages by the server itself, and a server component cannot set a cookie. So the session is
// read here first: what is renewed goes to the browser with the page, and the page finds nothing left to renew.
import { getSessionCookie } from 'better-auth/cookies'
import { type NextRequest, NextResponse } from 'next/server'
import { tracker } from 'tracker-api'

export async function proxy(request: NextRequest) {
  const response = NextResponse.next()
  // A guest has nothing to renew, and costs no call.
  if (!getSessionCookie(request)) return response
  const headers = { cookie: request.headers.get('cookie') ?? '' }
  const answer = await (await tracker()).fetch(new Request('http://tracker.internal/api/me', { headers }))
  for (const cookie of answer.headers.getSetCookie()) {
    response.headers.append('set-cookie', cookie)
    // Also for a static page or a file of public/: a cache that others share would give them this session.
    response.headers.set('cache-control', 'private, no-store')
  }
  return response
}

// Every page and every file. The API renews by itself.
//
// Not what a link loads ahead: with no `loading.js`, and without Partial Prefetching, Next.js draws nothing of a
// dynamic page for it, so it asks the API nothing and renews nothing. The page that is opened next renews. With
// either of the two, a layout would be drawn ahead and its renewal lost: take this condition away then.
// e2e/session.spec.ts fails on that.
export const config = {
  matcher: [
    {
      source: '/((?!api/|_next/static/|_next/image).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch', value: '1' }],
    },
  ],
}
