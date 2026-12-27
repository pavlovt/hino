# M49, step 1: the trial

Tried on 2026-12-27 on Windows, Node 26.15.1, pnpm 12.30.1. Versions: `@braceml/svelte` and `@braceml/core`
0.8.1, SvelteKit 3.7.0, Svelte 5.63.0, Vite 8.4.6, svelte-check 4.8.2, TypeScript 7.1.2, `hinojs` 0.53.2 from
npm, `graphql` 16.15.0.

## In short

BraceML works in the build and in server rendering. `svelte-check` does **not** work with it: it reads the file
as it is on disk, without the preprocessor. So `pnpm --filter store typecheck` fails on the page of this
trial, and by the plan this is solved first (in BraceML, or around it) before the pages are written.

The page was left as it is, with its `each` block, so the failure can be seen:

```
$ pnpm --filter store typecheck
ERROR "src\routes\+page.svelte" 12:10 "Expected token }\nhttps://svelte.dev/e/expected_token"
COMPLETED 532 FILES 1 ERRORS 0 WARNINGS 1 FILES_WITH_PROBLEMS
```

## 1. Does `@braceml/svelte` work with SvelteKit 3, Svelte 5 and Vite 8?

Yes for `vite dev`, `vite build` and server rendering. The configuration is in `vite.config.ts`, since SvelteKit 3 has no
`svelte.config.js`: `sveltekit({ preprocess: [braceml(), vitePreprocess()], ... })`.

- `pnpm --filter store build` ends with `done` from `@sveltejs/adapter-node`.
- The built server, asked for `/` with the cookie `session=ada`, answered `200` with
  `<p id="viewer">Viewer: ada</p><li>Kettle</li><li>Teapot</li>`.
- In Edge the page hydrated: the button went to `Clicked 1 times`, with no page error.

- `vite dev` rendered the same page on the server, and it hydrated in Edge. The one console error was a `404`
  for `/favicon.ico`. Hot replacement after an edit of a template: not tried.

## 2. Does `svelte-check` report a type error inside a BraceML template, with the right file and line?

Only by chance. It never runs the preprocessor on what it type checks.

| Template | Result of `svelte-check` |
| --- | --- |
| `p "{data.nothing}"` | `8:12 Property 'nothing' does not exist on type '{ viewer: string \| null; ... }'`, right line |
| `p title={data.nothing} "x"` | `8:17`, the same message, right line |
| `p "{data.viewer.toFixed()}"` | `8:7 'data.viewer' is possibly 'null'`, `8:19 Property 'toFixed' does not exist on type 'string'` |
| `if data.nothing {` ... `}` | `9:7 Expected token }`: a parse error, no type check |
| `each ... {` (the page of the trial) | `12:10 Expected token }` |

The first three pass through because `{...}` in a line of text or an attribute is also a Svelte expression in
the raw file. The same output comes with `braceml()` taken out of `preprocess`, which shows that the
preprocessor plays no part. A BraceML block (`if`, `each`, an element with `{ }`) is a parse error.
A nested element alone, `ul { li "{data.nothing}" }`, is one too.

- **TypeScript 7** (the version of the repository): `svelte-check` uses `@sveltejs/ts-content-mapper`
  0.2.2, which calls `svelte2tsx` on the file content. There is no call of `preprocess` in its `dist`.
- **TypeScript 6** (tried, then taken back): the same errors. A preprocessor that logs showed that
  `svelte-check` does run `braceml()`, and its output is valid Svelte that compiles, but the type check still
  reads the original. So going back to TypeScript 6 does not help.
- A parse error in one template **hides other errors of the project**: a wrong import in
  `src/routes/api/[...path]/+server.ts` was reported only once the template parsed.
- With the page written in Svelte's markup, `svelte-check` passes: 0 errors, 536 files. So the rest of this
  package is free of type errors.

Not tried: any way around it. Ideas only: a content mapper (or a `svelte-check` wrapper) from BraceML that
compiles the template and maps the lines back; or a change in the Svelte language tools.

## 3. Are the fields of `data` typed inside a BraceML template as in Svelte's markup?

No, not in general. In the lines that `svelte-check` can read (the first three of the table) the types are those
of `PageProps`, the same as in Svelte's markup. Inside a block nothing is checked. For comparison, in Svelte's
markup `{#each data.products as product}{product.price}` gives
`Property 'price' does not exist on type '{ id: string; name: string; }'`.

## 4. Does the `fetch` of the `load` stay in the process?

Yes. The built server ran with a preload that logs each request it receives
(`http.server.request.start`), each `undici` request and each `net.Socket.connect`. One visit to `/` logged one
line, `IN GET /`: no second request for `/api/graphql`, and no connection opened. The page had the answer of
the endpoint in it. The same preload, with a script that does one `fetch`, logs `OUT fetch GET http://127.0.0.1:4197/` and `OUT socket`, so a
request over the network would have shown.

## 5. Does the cookie of the browser reach the endpoint from the `load`?

Yes. `viewer` reads the cookie `session`: with `Cookie: session=ada` the page says `Viewer: ada`, without a
cookie `Viewer: nobody`. The `load` sets no cookie header itself. This was a same origin, relative URL.

## 6. Does the browser ask a second time when it hydrates?

No, for this `POST` with a JSON body. Tried in Edge (Playwright from `integrations/e2e`, built server), the
browser's requests to `/api/` and `__data.json`:

| `load` | First visit | Navigation in the browser back to `/` |
| --- | --- | --- |
| universal, `+page.ts` | none | `POST /api/graphql` |
| universal, body differs between server and browser | `POST /api/graphql` | `POST /api/graphql` |
| server, `+page.server.ts` | none | `GET /__data.json` |

The HTML carries `<script type="application/json" data-sveltekit-fetched data-url="/api/graphql"
data-hash="...">`. The browser reuses it when the URL, the headers and the body of the `load` are the same as
on the server. What follows (from the source of SvelteKit 3.7.0, `serialize_data.js` and `fetcher.js`):

- the body must be a string (or a view of bytes), and must be built the same in both places: no date, random
  value or browser state in it, and the same order of keys in the variables;
- the `load` must read the answer (`json()` or `text()`);
- `cache-control` of the answer plays no part for a `POST`;
- a response header that the `load` reads needs `filterSerializedResponseHeaders` in a hook (not tried);
- an answer with status 500 is inlined too.

## 7. What else was surprising

- A class in `resolvers` needs `@Injectable()`. Without it the build passes, the app fails at its first
  request (`no provider for Resolvers`), and the page showed empty data, since the first `load` did not look at
  `response.ok`. It does now. A `load` must also look at `errors` of GraphQL, which this one does not.
- Standard decorators in `src/lib/server/` work: Vite 8 transforms them in the build.
- `#lib/...` imports need the extension (`#lib/server/api.ts`), or the type is not found.
- `@braceml/svelte` is at 0.8.1; `brace-store` is on 0.3.0.
- The installation was not stopped by `minimumReleaseAge`. pnpm lists `drizzle-kit` and `vue-router` as
  awaiting approval of their `skills`; neither belongs to this package.

## Run it

```sh
cd integrations
pnpm install
pnpm --filter store build      # passes
pnpm --filter store typecheck  # fails, see above
pnpm --filter store dev
```

## Correction after the review: `braceml check`

Answers 2 and 3 above are true for `svelte-check` alone, and they are not the end of it. BraceML has its own
command for this, which the trial had not found: `braceml check` of `@braceml/cli` (0.8.1). It runs the
project's `svelte-check` on a copy in `.braceml-check/` in which each block is compiled, and reports each
problem at its line in the BraceML source. See "Type-checking" in BraceML's guide for Svelte.

Tried here, with TypeScript 7.1.2:

- `pnpm --filter store typecheck` is now `braceml check`. It ends with "svelte-check found 0 errors and 0
  warnings".
- With `product.nam` in place of `product.name` inside the `each` block it reports
  `src\routes\+page.svelte:13:20`, "Property 'nam' does not exist on type '{ id: string; name: string; }'.
  Did you mean 'name'?", and exits with an error. Line 13 is the line of the mistake in the BraceML source.

So a type error inside a template is reported with its line, also inside a block, and the fields of `data`
are typed there as in Svelte's markup. Nothing has to be fixed in BraceML first.

Not tried: `braceml check --watch`, and completion in an editor, which needs BraceML's extension for VS Code.

Open: `braceml check` still prints the notice `tsconfig_extends_missing` of SvelteKit, though `tsconfig.json` has the
lines it asks for. It is a notice, not an error, and its cause was not looked for.
