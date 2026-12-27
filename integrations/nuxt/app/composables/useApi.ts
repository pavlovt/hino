import { ClientError, type TrackerClient } from 'tracker-api/client'

/**
 * Loads something for a page. It is loaded once, on the server, and comes to the browser with the page.
 * What the API refuses becomes the error page, with the same status.
 */
export async function useApi<T>(key: string, work: (api: TrackerClient) => Promise<T>) {
  const { $api } = useNuxtApp()
  const router = useRouter()
  const { path } = useRoute()

  const loading = useAsyncData(key, async () => {
    try {
      return await work($api)
    } catch (cause) {
      if (!(cause instanceof ClientError)) throw cause
      // 400 is an id in the URL that is none.
      throw createError({ status: cause.status === 400 ? 404 : cause.status, message: cause.message })
    }
  })
  const { data, error } = loading

  // A failed load empties `data`, and the page is still there to show it. It keeps what it had.
  let last: T | undefined
  const value = computed(() => {
    last = (data.value as T | undefined) ?? last
    return last as T
  })
  const fail = (cause: { status?: number; message: string }) =>
    createError({ status: cause.status, message: cause.message, fatal: true })

  // Loaded again, and it is gone: somebody deleted the project, or removed this person from it. After a
  // page has itself deleted what it shows, it is on its way to another one, and this is no error.
  let shown = false
  watch(error, (cause) => {
    if (cause && shown && router.currentRoute.value.path === path) showError(fail(cause))
  })

  await loading
  if (error.value) throw fail(error.value)
  shown = true
  return value
}
