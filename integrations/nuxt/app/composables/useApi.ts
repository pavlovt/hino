import { type ReadyCall, ToriokiError } from 'torioki'
import api from '~/torioki'

/**
 * Loads something for a page, and loads it again when it changes. The server's answer comes to the browser
 * with the page, and what another page has asked for is there at once. `call` is read again when the state in
 * it changes. What the API refuses becomes the error page, with the same status.
 *
 * A page that deletes what it shows calls `stop` first, or it would ask for it in vain, and `refetch` when that
 * failed.
 */
export async function useApi<T>(call: () => ReadyCall<T>, options: { staleTime?: number } = {}) {
  const answer = query(api, call, { ...options, keepPrevious: true })

  /** On the server a query has no error for what may pass, such as a 500. */
  const fail = (cause: unknown) => {
    if (cause !== undefined && !(cause instanceof ToriokiError)) return cause
    // 400 is an id in the URL that is none.
    const status = cause?.status === 400 ? 404 : (cause?.status ?? 503)
    return createError({ status, message: cause?.message, fatal: true })
  }

  // Loaded again, and it is gone: somebody deleted the project, or removed this person from it. Before the
  // `await`, after which a watcher would not end with the page.
  let shown = false
  watch(
    () => answer.error,
    (cause) => {
      if (shown && cause instanceof ToriokiError && cause.status) showError(fail(cause) as Error)
    },
  )

  await answer.load()
  if (answer.current === undefined) throw fail(answer.error)
  shown = true
  return {
    // Known by now, and a failure later leaves it.
    data: computed(() => answer.current as T),
    stop: () => answer.stop(),
    refetch: () => answer.refetch(),
  }
}
