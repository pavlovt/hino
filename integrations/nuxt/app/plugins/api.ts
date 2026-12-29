import { trackerClient } from 'tracker-api/client'
import api from '~/torioki'

/**
 * `$api` is the typed client, for writes: over HTTP in a browser, and within the process while a page is
 * rendered.
 */
export default defineNuxtPlugin(() => ({ provide: { api: trackerClient({ fetch: useClient(api).fetch }) } }))
