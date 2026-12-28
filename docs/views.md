# Views: pages with BraceML

A route can answer with a page. `@Render('home')` makes the handler's result the data of a
view, and the response the view's HTML. The views are [BraceML](https://pavlovt.github.io/braceml/)
templates, through the `braceml()` plugin.

```powershell
pnpm add @braceml/html
```

```ts
import { fileURLToPath } from 'node:url'
import { Controller, createApp, Get, inject, Render } from 'hinojs'
import { braceml } from 'hinojs/braceml'

@Controller()
export class PageController {
  private articles = inject(Articles)

  @Get()
  @Render('home') // views/home.braceml
  home() {
    return { articles: this.articles.all() }
  }
}

const app = await createApp({
  controllers: [PageController],
  plugins: [
    braceml({
      views: fileURLToPath(new URL('./views', import.meta.url)),
      globals: { site: 'My site' },
    }),
  ],
})
```

```text
// views/home.braceml
Layout title="Articles" {
  h1 'Articles'
  each articles as article (article.slug) {
    p > a href="/articles/{article.slug}" '{article.title}'
  } else {
    p 'Nothing yet.'
  }
}
```

```text
// views/Layout.braceml
doctype html
html lang=en {
  head > title '{title} · {site}'
  body {
    main {
      @render children()
    }
  }
}
```

A view reads its data by plain names: `articles`, not `data.articles`. What it prints is
escaped. A file with an upper-case name is a component, and `Layout` here is one.
[BraceML's server guide](https://github.com/pavlovt/braceml/blob/main/docs/server.md) has the language:
loops, conditions, components, snippets and `@html`.

## What the handler returns

| The handler returns | The response |
|---|---|
| an object | the view with that data, `200`, `text/html` |
| nothing | the view with no data |
| a `Response`, such as `c.redirect('/articles/hello', 303)` | that response |
| anything else: a string, a number, an array | a `500`, and a line in the log |

Everything before the handler is as on any route: schemas, guards, `@Use()` middleware,
`@Header()`, request scope and versions. `@HttpCode()` sets the status; without it a page
is a `200`, also after a `POST`. A route is a page or an API route, so `@Render()` takes
no `response` schema and cannot be combined with `@Sse()`.

A form is read as the body and checked by the same kind of schema as JSON. Answer it with a
redirect:

```ts
import type { Context } from 'hono'

const newArticle = { body: z.object({ title: z.string().min(3), body: z.string().min(1) }) }

@Controller()
export class ArticleController {
  private articles = inject(Articles)

  @Post('articles', newArticle)
  @Render('article')
  create({ body }: Input<typeof newArticle>, c: Context) {
    const article = this.articles.add(body.title, body.body)
    return c.redirect(`/articles/${article.slug}`, 303)
  }
}
```

## Globals

`globals` are the values every view and component can read by name: the site's name,
helper functions. Give a function for values of the request, such as the signed-in user. It
may be `async`.

```ts
import { braceml } from 'hinojs/braceml'

braceml({
  views,
  globals: (c) => ({
    site: 'My site',
    path: c.req.path,
    user: c.get('user'),
    formatDate: (date: Date) => date.toISOString().slice(0, 10),
  }),
})
```

A view's own data overrides a global of the same name.

## Error pages

An error on a page should be a page. `errorViews` names the view for a status, and
`default` the view for the rest:

```ts
import { braceml } from 'hinojs/braceml'

braceml({ views, errorViews: { 404: 'not-found', default: 'error' } })
```

```text
// views/error.braceml
Layout title={title} {
  h1 '{status} {title}'
  if detail {
    p '{detail}'
  }
  if errors {
    ul {
      each errors as issue {
        li '{issue.path}: {issue.message}'
      }
    }
  }
}
```

The view's data is the [problem](errors.md) that an API route would have sent: `status`,
`title`, `detail`, and `errors` for a validation error. Which errors become a page:

| The request | The error is |
|---|---|
| matches a `@Render()` route | a page, wherever it was thrown: a guard, a schema, middleware or the handler |
| matches no route, and accepts `text/html`, as a browser does | the page for `404` |
| anything else, such as an API route, or a route of a mounted router | a problem document, as before |

- An error that `mapError` turned into a `Response` is sent as it is.
- A status without a view, when there is no `default`, is a problem document, or what
  [`renderProblem`](errors.md#another-shape-than-a-problem-document) makes of it.
- When an error view itself fails, the same is sent and the failure is logged.

## Checked at boot

Every view that a `@Render()` or `errorViews` names is compiled when the app boots. A view
that is missing, that is outside the views folder, also through a link, or that has a syntax error, stops
the boot with the route and the file:

```text
hino: GET / (PageController.home): the view 'home' cannot be used: there is no /app/views/home.braceml
```

Two things show only when a page is rendered, and are then a logged `500`: a component
that is not found, and a mistake in an expression. `strict: true` adds one more check
there: a name that is in neither the data nor the globals throws, where it would have
printed nothing. Turn it on in development and in tests.

## Options

| Option | What it is |
|---|---|
| `views` | the folder of the views: `@Render('posts/list')` is `<views>/posts/list.braceml`. An empty one stops the boot |
| `components` | folders searched for components, in order. Default: the views folder |
| `globals` | an object, or a function of the request's `Context` |
| `errorViews` | views by status, and `default` |
| `cache` | keep compiled views without looking at their files again. Default: on when `NODE_ENV` is `production`. Otherwise a view is compiled again when its file changes |
| `strict` | throw for a name that is not in the data or the globals |

## Pages and an API in one app

Pages are routes like the others, so one app can have both, with the same services behind
them. Pages are left out of the [OpenAPI document](openapi.md) and of the
[typed client](client.md), and `app.routes()` marks them with `kind: 'view'`.

Static files such as a style sheet are Hono's:

```ts
import { serveStatic } from '@hono/node-server/serve-static'

app.hono.use('/static/*', serveStatic({ root: './public' }))
```

## Testing

`app.request()` returns the page, and a service can be replaced as in any test:

```ts
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('the home page lists the articles', async () => {
  const app = await createTestApp({
    ...options,
    overrides: [{ provide: Articles, useValue: { all: () => [{ slug: 'hello', title: 'Hello' }] } }],
  })

  const page = await (await app.request('/')).text()

  expect(page).toContain('<a href="/articles/hello">Hello</a>')
})
```

## Another template engine

`@Render()` and the error pages are in the core, and they ask one provider for the HTML.
`braceml()` provides it; for another engine, provide your own:

```ts
import { createApp, VIEW_RENDERER, type ViewRenderer } from 'hinojs'

const renderer: ViewRenderer = {
  // The HTML of a view. `c` is the request.
  render: (view, data, c) => engine.render(`${view}.html`, { ...data, path: c.req.path }),
  // Optional. Called at boot for every view of a @Render(): throw when it cannot be used.
  check: (view) => engine.compile(`${view}.html`),
  // Optional. The view for an error with this status.
  errorView: (status) => (status === 404 ? 'not-found' : 'error'),
}

const app = await createApp({
  controllers,
  providers: [{ provide: VIEW_RENDERER, useValue: renderer }],
})
```

## Limits

- **A page is one string.** It is sent when it is complete; a view is not streamed.
- **Views are code you trust.** An expression in a view is JavaScript. Do not render a
  template that a user wrote.
- **`braceml()` reads files**, so it needs a runtime with a file system: Node, Bun or
  Deno.

The [site example](../examples/site/app.ts) has pages, a form, error pages and an API in
one app.

BraceML also writes the pages of a SvelteKit front end, with `@braceml/svelte`, in place of Svelte's own markup. Hino
does not render those pages: SvelteKit does. The [store](https://github.com/pavlovt/hino/tree/main/integrations/store) is an example, with
[Hino behind it](sveltekit.md#a-larger-example-the-store).
