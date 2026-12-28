import { TrieRouter } from 'hono/router/trie-router'
import type { App } from '../app.js'
import { joinPath } from '../http/router.js'
import type { GraphqlOptions } from './index.js'

/**
 * What the page loads when the app does not serve it: the versions, and what the files must be. GraphiQL 4 is
 * the last one that is a single file, and React 18 the last one with a file for a script tag. GraphiQL 5 and
 * later are modules that a CDN builds and that load more modules, which no `integrity` in the page covers.
 */
const FILES = {
  css: {
    url: 'https://cdn.jsdelivr.net/npm/graphiql@4.1.2/graphiql.min.css',
    hash: 'sha384-1el1QShFBnnXTx9x/Cprg82hZWKt0ry29OAYIXt05swbi0KcZDFoj0CWguMpopJr',
  },
  react: {
    url: 'https://cdn.jsdelivr.net/npm/react@18.3.1/umd/react.production.min.js',
    hash: 'sha384-DGyLxAyjq0f9SPpVevD6IgztCFlnMF6oW/XQGmfe+IsZ8TqEiDrcHkMLKI6fiB/Z',
  },
  reactDom: {
    url: 'https://cdn.jsdelivr.net/npm/react-dom@18.3.1/umd/react-dom.production.min.js',
    hash: 'sha384-gTGxhz21lVGYNMcdJOyq01Edg0jhn/c22nsx0kyqP0TxaV5WVdsSH1fSDUf5YJj1',
  },
  graphiql: {
    url: 'https://cdn.jsdelivr.net/npm/graphiql@4.1.2/graphiql.min.js',
    hash: 'sha384-9XdHu7ajgGJziD4J1zNBKQ842Q/+zZfDv+ib1eMhZWBH6hPAs806x+Jbcf0yNO6B',
  },
}

const quoted = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** Asks for one answer. */
const ASKS = (endpoint: string) => `  const fetcher = async (request, options) => {
    // Set, not added: a "Content-Type" that was typed too would make a list of two.
    const headers = new Headers(options?.headers)
    headers.set('content-type', 'application/json')
    headers.set('accept', 'application/json')
    const response = await fetch(${endpoint}, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify(request),
    })
    const text = await response.text()
    try {
      return JSON.parse(text)
    } catch {
      return { status: response.status, body: text }
    }
  }`

/**
 * The same, and a subscription as an async iterable. That is no async generator: the stop button of GraphiQL
 * calls `return()`, and a generator that waits for the next event would hear it only with that event.
 */
const ASKS_AND_LISTENS = (
  endpoint: string,
) => String.raw`  const send = (request, options, accept, signal) => {
    // Set, not added: a "Content-Type" that was typed too would make a list of two.
    const headers = new Headers(options?.headers)
    headers.set('content-type', 'application/json')
    headers.set('accept', accept)
    return fetch(${endpoint}, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify(request),
      signal,
    })
  }
  const read = async (response) => {
    const text = await response.text()
    try {
      return JSON.parse(text)
    } catch {
      return { status: response.status, body: text }
    }
  }
  const isSubscription = (request) => {
    // Read from what is sent: the parsed copy that GraphiQL passes can be of the text before the last keys.
    let definitions = []
    try {
      definitions = GraphiQL.GraphQL.parse(request.query).definitions
    } catch {
      // The server says what is wrong with it.
    }
    const operations = definitions.filter(({ kind }) => kind === 'OperationDefinition')
    const asked = request.operationName
      ? operations.find(({ name }) => name?.value === request.operationName)
      : operations[0]
    return asked?.operation === 'subscription'
  }
  const listen = (request, options) => {
    const controller = new AbortController()
    const decoder = new TextDecoder()
    const done = { value: undefined, done: true }
    let reader
    let text = ''
    let over = false
    const last = (value) => {
      over = true
      return { value, done: false }
    }
    const nextOf = async () => {
      if (!reader) {
        const response = await send(request, options, 'text/event-stream, application/json', controller.signal)
        const isStream = response.headers.get('content-type')?.startsWith('text/event-stream')
        if (!isStream) return last(await read(response))
        reader = response.body.getReader()
      }
      while (true) {
        const end = text.indexOf('\n\n')
        if (end === -1) {
          const chunk = await reader.read()
          if (chunk.done) {
            return last({ errors: [{ message: 'The stream ended. Run the subscription again.' }] })
          }
          text += decoder.decode(chunk.value, { stream: true })
          continue
        }
        // A comment is a block without an event.
        const lines = text.slice(0, end).split('\n')
        text = text.slice(end + 2)
        if (lines.includes('event: complete')) {
          over = true
          return done
        }
        const data = lines.find((line) => line.startsWith('data: '))
        if (lines.includes('event: next') && data) return { value: JSON.parse(data.slice(6)), done: false }
      }
    }
    return {
      [Symbol.asyncIterator]() {
        return this
      },
      async next() {
        if (over) return done
        try {
          const step = await nextOf()
          return controller.signal.aborted ? done : step
        } catch (error) {
          if (controller.signal.aborted) return done
          over = true
          throw error
        }
      },
      async return() {
        over = true
        controller.abort()
        return done
      },
    }
  }
  const fetcher = async (request, options) =>
    isSubscription(request)
      ? listen(request, options)
      : read(await send(request, options, 'application/json'))`

/**
 * The page. It holds no data: GraphiQL asks the endpoint, with the cookies that the browser has for it and the
 * headers that are typed into its "Headers" tab.
 */
function graphiqlPage(endpoint: string, assets: string | undefined, listens: boolean): string {
  const from = ({ url, hash }: { url: string; hash: string }): string => {
    if (assets === undefined) return `"${url}" integrity="${hash}" crossorigin="anonymous"`
    return `"${quoted(assets.replace(/\/+$/, ''))}/${url.slice(url.lastIndexOf('/') + 1)}"`
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>GraphiQL</title>
<style>body { margin: 0 } #graphiql { height: 100vh }</style>
<link rel="stylesheet" href=${from(FILES.css)} />
</head>
<body>
<div id="graphiql"></div>
<script src=${from(FILES.react)}></script>
<script src=${from(FILES.reactDom)}></script>
<script src=${from(FILES.graphiql)}></script>
<script>
${(listens ? ASKS_AND_LISTENS : ASKS)(JSON.stringify(endpoint).replace(/</g, '\\u003c'))}
  ReactDOM.createRoot(document.getElementById('graphiql')).render(
    React.createElement(GraphiQL, { fetcher, defaultEditorToolsVisibility: true }),
  )
</script>
</body>
</html>
`
}

/** The path whose guards would run in front of the page, if there is one. */
function guardedBy(app: App, page: string): string | undefined {
  const mounted = app.mounts().filter((mount) => mount.guards.length > 0)
  // The guards of the OpenAPI document and its page are at those paths alone.
  const exact = mounted.find((mount) => app._exactMounts.has(mount) && mount.path === page)
  if (exact) return exact.path
  const whole = mounted.filter((mount) => !app._exactMounts.has(mount))
  const mountedAt = whole.map((mount) => [mount.path, joinPath(mount.path, '*')] as const)
  return [...mountedAt, ...app._guardedPlaces].find(([, pattern]) => {
    // Asked of a router of Hono, since the path of a controller may have parameters.
    const router = new TrieRouter<true>()
    router.add('ALL', pattern, true)
    return router.match('GET', page)[0].length > 0
  })?.[0]
}

/** Where the endpoint with this `path` is, under the app's prefix. Known once the routers are mounted. */
export function endpointOf(app: App, path: string): string {
  const own = joinPath(path)
  // Every mounted path starts with the same prefix, so of those that end like this one it is the shortest. An
  // endpoint without a path of its own is at the prefix, and that has no `/` at its end.
  const [endpoint = own] = app
    .mounts()
    // The OpenAPI document and its page are not under the prefix.
    .filter((mount) => !app._exactMounts.has(mount))
    .map((mount) => mount.path)
    .filter((each) => own === '/' || each.endsWith(own))
    .sort((a, b) => a.length - b.length)
  return endpoint
}

/** Adds the page of the option `ui`, or stops the boot where it would show nothing or too much. */
export function addPage(app: App, path: string, options: GraphqlOptions): void {
  if (!options.ui) return
  if (options.introspection !== true) {
    throw new Error(
      'hinojs/graphql: `ui` needs `introspection: true`. GraphiQL reads the schema from the endpoint, and ' +
        'without it the page has nothing to show.',
    )
  }
  // The variable can only refuse more here, so where there is none nothing opens that was closed.
  if (globalThis.process?.env?.NODE_ENV === 'production' && options.uiInProduction !== true) {
    throw new Error(
      'hinojs/graphql: `ui` is set and NODE_ENV is `production`. Leave `ui` out there, or say ' +
        '`uiInProduction: true` if everybody may read the schema.',
    )
  }
  const endpoint = endpointOf(app, path)
  const page = joinPath(options.ui)
  if (page === endpoint || page.startsWith(`${endpoint}/`)) {
    throw new Error(
      `hinojs/graphql: the page \`ui\` is at ${page}, and the endpoint at ${endpoint} takes that path with ` +
        'its guards. Give the page a path that does not start with that of the endpoint.',
    )
  }
  const guarded = guardedBy(app, page)
  if (guarded !== undefined) {
    throw new Error(
      `hinojs/graphql: the page \`ui\` is at ${page}, and guards run for every path under ${guarded}, so a browser ` +
        'could not open it with a token. Give the page a path outside of it. Where `guardUnknownPaths` ' +
        'covers all paths, give the app a `prefix`: the page is outside of that.',
    )
  }
  const html = graphiqlPage(endpoint, options.uiAssets, Boolean(options.subscriptions))
  app.hono.get(page, (c) => {
    // A page of another site that shows this one in a frame could lead the clicks of a user who is signed in. The
    // page has no policy of its own. One of the app's middleware stays beside this, and a browser keeps to both.
    c.header('content-security-policy', "frame-ancestors 'none'", { append: true })
    return c.html(html, 200, { 'x-frame-options': 'DENY', 'cache-control': 'no-store' })
  })
}
