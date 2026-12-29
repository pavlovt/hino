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
    // Only the API's: a call to another site sets no cookie here. A call that no page waited for can be too late.
    if (typeof request === 'string' && request.startsWith('/api/') && !res.headersSent) {
      for (const cookie of answer.headers.getSetCookie()) res.appendHeader('set-cookie', cookie)
    }
    return answer
  }
})
