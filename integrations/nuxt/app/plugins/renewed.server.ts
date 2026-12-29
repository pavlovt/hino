/**
 * better-auth renews a session once a day, with a new cookie in the answer to whichever request comes first. While
 * a page is rendered that is a call of the server itself, and `event.fetch` leaves its cookies there. They go to
 * the visitor with the page: without them, a person who comes back every day is signed out after a week.
 */
export default defineNuxtPlugin(() => {
  const event = useRequestEvent()
  if (!event) return
  const { fetch } = event
  // The event is this request's own, so a cookie never reaches another visitor.
  event.fetch = async (request, init) => {
    const answer = await fetch(request, init)
    const { res } = event.node
    // Only what the API says of this visitor: not another site, and not a call with the cookie of another account.
    // `event.fetch` sends the visitor's cookie where a call has none. A call that no page waited for can be too late.
    const own = event.headers.get('cookie')
    const sent = new Headers(init?.headers).get('cookie') ?? own
    if (own && sent === own && typeof request === 'string' && request.startsWith('/api/') && !res.headersSent) {
      for (const cookie of answer.headers.getSetCookie()) res.appendHeader('set-cookie', cookie)
    }
    return answer
  }
})
