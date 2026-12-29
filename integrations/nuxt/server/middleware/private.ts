// A page is drawn for one person, so nothing on the way may keep it. The files under /_nuxt are for
// everybody, and the API has its own header: see server/api.
import { defineHandler } from 'nuxt/server'

export default defineHandler((event) => {
  const { pathname } = event.url
  if (pathname.startsWith('/_nuxt/') || pathname.startsWith('/api/')) return
  event.res.headers.set('cache-control', 'private, no-store')
})
