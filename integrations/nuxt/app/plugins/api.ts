import api, { typed } from '~/torioki'

/** `$api` is the typed client: over HTTP in a browser, and within the process while a page is rendered. */
export default defineNuxtPlugin(() => ({ provide: { api: typed(useClient(api)) } }))
