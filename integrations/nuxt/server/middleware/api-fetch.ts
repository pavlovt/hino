// The API for a page that is rendered on the server: `app/plugins/api.ts` takes it from the event, since
// the Vue app must not import server code. A call goes straight to Hino in this process, without a network
// request, and carries the visitor's cookie, because the guards need to know who asks.
import { defineHandler } from 'nuxt/server'
import { tracker } from 'tracker-api'

export default defineHandler((event) => {
  const cookie = event.req.headers.get('cookie')
  event.context.apiFetch = async (url: string, init?: RequestInit) => {
    // The host is never contacted. Hino reads only the path.
    const request = new Request(new URL(url, 'http://tracker.internal'), init)
    if (cookie) request.headers.set('cookie', cookie)
    return (await tracker()).fetch(request)
  }
})
