import { trackerClient } from 'tracker-api/client'

type ApiFetch = (url: string, init?: RequestInit) => Promise<Response>

/** `$api` is the typed client: over HTTP in a browser, and within the process while a page is rendered. */
export default defineNuxtPlugin(() => {
  const apiFetch = useRequestEvent()?.context.apiFetch as ApiFetch | undefined
  return { provide: { api: trackerClient(apiFetch ? { fetch: apiFetch } : {}) } }
})
