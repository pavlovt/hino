import { ToriokiError } from 'torioki'
import api from '~/torioki'

/** What `request()` of the typed client gives. */
type Asked<T> = { url: string; method: string; headers: Record<string, string>; '~data'?: T }

/**
 * Loads something for a page, and loads it again when it changes. The server's answer comes to the browser
 * with the page, and what another page has asked for is there at once. `call` is read again when the state in
 * it changes. What the API refuses becomes the error page, with the same status.
 */
export async function useApi<T>(call: () => Asked<T>, options: { staleTime?: number } = {}) {
  const client = useClient(api)
  const router = useRouter()
  const { path } = useRoute()
  const answer = query(api, call, { ...options, keepPrevious: true })

  const fail = (cause: unknown) => {
    if (!(cause instanceof ToriokiError)) return cause
    // 400 is an id in the URL that is none.
    return createError({ status: cause.status === 400 ? 404 : cause.status, message: cause.message, fatal: true })
  }

  // Loaded again, and it is gone: somebody deleted the project, or removed this person from it. After a
  // page has itself deleted what it shows, it is on its way to another one, and this is no error.
  let shown = false
  watch(
    () => answer.error,
    (cause) => {
      if (cause instanceof ToriokiError && cause.status && shown && router.currentRoute.value.path === path)
        showError(fail(cause) as Error)
    },
  )

  // Not left to the query: on the server, it does not say what failed.
  const { url, ...asked } = call()
  if (!client.known(url, asked)) {
    try {
      await client(url, { ...asked, cache: options })
      // The same answer, without another request: `current` has it when this is done.
      await answer.load()
    } catch (cause) {
      throw fail(cause)
    }
  }
  shown = true
  // Known by now, and a failure later leaves it.
  return computed(() => answer.current as T)
}
