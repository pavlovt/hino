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

/**
 * The page. It holds no data: GraphiQL asks the endpoint, with the cookies that the browser has for it and the
 * headers that are typed into its "Headers" tab.
 */
function graphiqlPage(endpoint: string, assets: string | undefined): string {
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
  const fetcher = async (request, options) => {
    // Set, not added: a "Content-Type" that was typed too would make a list of two.
    const headers = new Headers(options?.headers)
    headers.set('content-type', 'application/json')
    headers.set('accept', 'application/json')
    const response = await fetch(${JSON.stringify(endpoint).replace(/</g, '\\u003c')}, {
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
  }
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
  return [...mounted.map((mount) => mount.path), ...app._guardedPlaces].find((place) => {
    // Asked of a router of Hono, since the path of a controller may have parameters.
    const router = new TrieRouter<true>()
    router.add('ALL', joinPath(place, '*'), true)
    return router.match('GET', page)[0].length > 0
  })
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
  // Every mounted path starts with the same prefix, so of those that end like this one it is the shortest.
  const [endpoint = joinPath(path)] = app
    .mounts()
    .map((mount) => mount.path)
    .filter((each) => each.endsWith(joinPath(path)))
    .sort((a, b) => a.length - b.length)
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
  const html = graphiqlPage(endpoint, options.uiAssets)
  app.hono.get(page, (c) => c.html(html))
}
