# Audit of the applications of M51 and M52: torioki and re-runes in use

Written on 2026-12-29 by Fable 5.2, for the owner of Hino, torioki and re-runes. It covers the tracker with
Next.js, Nuxt and Angular through torioki (SvelteKit without it, the control), and the store with re-runes in
React, Vue and Angular on `store-api` (the SvelteKit `store`, the control).

What was looked at: `integrations/` at commit `53ea7ab` (its code is that of `cfe7f9d`), as built by
`pnpm build` at 18:15 that day; torioki 0.24.1 (`D:\work\small\zapas`, and the copy the apps install);
`@re-runes/*` 0.15.0 (`D:\work\small\re-runes`, and the installed copies); `hinojs` 0.63.0 in the stores.
Every number below was measured for this audit; the scripts are listed at the end. A claim of
`AUDIT-APPS-NOTES.md` is repeated only where it was checked, and section 8 lists what was not.

## 1. Summary

**torioki**

- It costs each tracker about 18 kB of gzipped JavaScript (47 to 48 kB minified). In the Angular tracker that
  is twice the app's own code and 16.5 % of what the browser loads.
- Over one flow of 22 steps the API answered 58 calls in the SvelteKit control, **44 in Nuxt, 65 in Angular and
  72 in Next.js**. Only in Nuxt did torioki lower the load of the API.
- **Every write of the user loads what is on the screen twice**, in all three apps: once for the drop that the
  write makes, once for the page's own event on the change stream. That is 10 of the 29 calls that six writes
  cost in Nuxt and in Angular.
- The cache paid only where answers are kept for long and a stream drops them (Nuxt: 4 calls where the control
  makes 21). Angular keeps an answer for one second and gets nothing. In Next.js only the board uses it.
- At run time a call through torioki costs 5 to 46 microseconds more than `fetch`: nothing beside a request.
- The apps wrote the same code around it three times: the status of a page that a server renders, a helper to
  send a typed call, and the sharing of a change stream.

**re-runes**

- It costs each store 10.6 to 15.0 kB gzip (33 to 49 kB minified), 13 to 16 % of the bundle.
- Over one flow of 22 steps the stores with re-runes sent **29 operations where the SvelteKit control ran 43**,
  the same 29 in React, Vue and Angular. A mutation writes its answer with `set()` and costs one operation; the
  control runs the layout and the page again and costs three.
- **Both faults of kept data that the reviews found in the React store were ones that `set()` allows**: an
  answer for the visitor who left, and a late answer over a newer one. The code that now prevents them is the
  same 25 lines in each of the three stores.
- The store layer is written three times, because a rune file names its framework's package. Angular's is the
  React one with the imports changed (about 70 of 1,038 lines differ); Vue's differs in about a quarter.
- A deep `$state` of 1,000 objects costs six times what it costs in Vue to make and read once (5.9 ms against
  1.0 ms). The stores do not pay it: the answer of a `resource` is not wrapped.

**The work**

- The trials before building and the reviews by Fable found what mattered. Porting to Vue and Angular before
  the review of the React model had ended cost a second round in each port.
- Three claims of the notes do not hold as written (section 8). The largest cost of torioki, the second load
  after a write, was noted while building and never measured or tested.

## 2. Suggestions, ordered by value

"Verified" means read in the library's source or docs for this audit. "Assumed" means not checked.

### 1. torioki, with Hino: no second load after one's own write

- **Evidence.** Measured (section 4): "add a task" answers 5 calls in Nuxt and Angular where 3 would do, and 8
  in Next.js. The second load comes 100 ms after the first, from the page's own event.
- **Verified.** `followChanges` takes `{ drops, change, request }` and nothing else
  (`src/browser.ts:245-257`); every event drops. `change` can leave an event out, but only the app knows which
  event is its own, and the tracker's event names the user (`integrations/api/src/live.ts:9-14`, `by`), not
  the tab: leaving out by user would leave a second tab of the same person old.
- **Proposal.** The client names itself, and the stream leaves out what it did itself:

  ```ts
  const api = createClient({ origin: true }) // sends `x-torioki-origin: <an id of this page>` with each write
  followChanges(api, '/changes', { drops: '/projects', from: ({ data }) => JSON.parse(data).origin })
  // an event whose `from` is this client's own id drops nothing
  ```

  In Hino, the tracker puts that header into the event beside `by`. Nothing in Hino itself has to change.
- **Cost.** Small in torioki: one header, one comparison. One field in the app's event.
- **Breaks.** Nothing; it is asked for. The header reaches other origins unless it is kept to the client's own.
- **Assumed.** That an own write always drops at least what its event would drop. Where the event speaks of
  more than the write's `invalidates`, the rest would stay old: `from` should skip only what the write dropped.

### 2. re-runes: a written answer knows its order and its visitor

- **Evidence.** The review of the React shop found a late answer of an older cart mutation over a newer one,
  and an answer written for the visitor who had left. The fix is in every mutation of three stores
  (`integrations/store-react/src/store/actions.ts:21-38`, `:93-98`, `:116-147`, `:159-176`).
- **Verified.** `set()` writes whatever it is given, drops the running request and marks the data fresh
  (`packages/core/src/resource.ts:422-437`). `clear()` drops a running query, never a mutation. An edit of
  `docs/graphql.md` that is not committed yet gives the counters as a recipe.
- **Proposal.** A ticket taken before the request:

  ```ts
  const write = cart.begin()            // or visitor.begin() for a group, shared by several resources
  const answer = await gql.send(AddToCart, variables)
  if (!write.set({ cart: answer.addToCart })) void cart.invalidate()
  // false, and nothing written, when a later begin() of the same resource has written,
  // or when the resource or one of its groups was cleared since
  ```

- **Cost.** Small: two counters in `Resource`, one in `ResourceGroup`. About 60 lines leave each store.
- **Breaks.** Nothing: `set()` stays.

### 3. torioki: the status of a page that a server renders

- **Evidence.** Three apps wrote it: Angular in `integrations/angular/src/app/loading.ts` (85 lines, about 35
  of them for this) and each route's calls a second time (`app.routes.ts:21-48`); Nuxt `useApi.ts:35-45`; Next.js `lib/api.ts:37-47`.
- **Verified.** By design a failure is not handed over, and on a server a query has no `error`
  (`docs/server-rendering.md`, "What is not in the HTML": "do not read the status of a page from the `error`
  of a query. Make that call yourself").
- **Proposal.** Hand over the status of a failed call, without its body, under the rules that an answer has (no
  headers but `accept`, no `scope`, no `key`). On the server and at the browser's first read the query then
  has `error` with that status, and the browser does not ask again while it is fresh. On top of it, one helper
  for each entry: `provideTorioki({ client, status: true })` sets the status of Angular's answer from the first
  query that was refused, and the Nuxt module does the same.
- **Cost.** Medium: `memory.ts`, `reactive.ts` and three entries.
- **Breaks.** A page that today renders "Loading" on the server for a missing thing renders "Not found", and
  the browser makes one request fewer. Before 1.0 that is a minor version.
- **Assumed.** That failures were left out from caution and not because something cannot carry them.

### 4. re-runes: one rune file for three frameworks

- **Evidence.** Of the 14 files of `store-react/src/store` (1,038 lines), 10 differ from Angular's by 4 lines
  or fewer, which are the imports; `actions.ts` (214 lines) differs by 3 lines in both ports, `filters.ts` by
  none. The review's fix of the model (the role in "who is the visitor") had to be carried to each port by hand.
- **Verified.** No page of the docs says how to share a rune file (searched `frameworks.md`,
  `shared-modules.md`, `faq.md`, `graphql.md`). `resource` of a framework's package is core's behind a bridge (602 bytes
  in the Vue bundle, 989 in Angular's), so core's cannot simply be imported in its place.
- **Proposal.** One name that the bundler plugin of each framework resolves to its own package:
  `import { $state } from 're-runes'` and `import { resource } from 're-runes/reactivity'`, with types from
  the common part.
- **Cost.** Medium: an alias in three plugins, and a package of types that holds only what all three have.
- **Breaks.** Nothing. Vue's rune files differ more than Angular's (`diff` gives 38 to 113 lines in six of
  them), so Vue gains less. Why they differ was not looked into.

### 5. re-runes: a group that knows when the visitor may have changed

- **Evidence.** Back after sign-out showed an admin page from the browser's back/forward cache (review of the
  React admin); another tab's sign-in left the old name in the header. All three stores now have the same
  `pageshow` listener (`store-react/src/store/instance.rune.ts:10-14`) and `Session.seen()`
  (`session.rune.ts:58-69`), called from every fetcher of a visitor's query.
- **Verified.** `ResourceGroup` has `invalidate()` and `clear()` and no listener
  (`packages/core/src/resource-group.ts`). `refetchOnFocus` hears `visibilitychange` and `online`, not
  `pageshow`, and only fetches what is stale (`resource.ts:548-560`).
- **Proposal.** `resourceGroup('visitor', { clearOnRestore: true, tabs: true })`: cleared when the page comes
  back from the back/forward cache, and a `clear()` is passed to the other tabs by `BroadcastChannel`.
- **Cost.** Small to medium. **Breaks** nothing; both are options.
- **Not solved by it.** A sign-in in another tab that never calls `clear()` there, as with a cookie set by
  another app. That still needs the comparison in the fetcher.

### 6. torioki: `followChanges` for several pages

- **Evidence.** `integrations/nextjs/lib/follow.ts` (46 lines) and `integrations/nuxt/app/utils/follow.ts`
  (49 lines) share one stream between the pages of a project, keep it a second after a page goes, and drop the
  project's answers when it ends. Angular does none of it and opened 8 streams in the flow where the others
  opened 2. All three call `watchProject` of `tracker-api`; none uses `followChanges`.
- **Verified.** Each call of `followChanges` opens a stream of its own, and stopping drops nothing
  (`src/browser.ts:245`, `docs/streams.md`).
- **Proposal.** `followChanges(api, url, { drops, linger: 1000, dropAtEnd: true })`: calls with the same client
  and URL share one stream; the last stop closes it after `linger`; then `drops` is dropped, since nobody says
  any more when it changes. With it a long `staleTime` is safe, which is what made Nuxt cheap.
- **Cost.** Small. **Breaks** nothing with the defaults as they are.

### 7. torioki: send a call as `request()` gives it

- **Evidence.** `integrations/angular/src/app/api.ts:29-30` (`send`), `integrations/nextjs/lib/api.ts:26-31`
  (`Asked<T>`, `ask`), `integrations/nuxt/app/composables/useApi.ts:5`, `:36-39`.
- **Verified.** A call is `(url: FetchInput, options?)` (`src/client.ts:58`); the type that a call carries in
  `~data` is read for a query's source only (`src/query-types.ts:36`).
- **Proposal.** `api.send(call)`, typed by `~data`, and the same form for `known`, `peek`, `set` and `forget`.
  A method of its own, not an overload of `api()`: a `Request` has a `url` too.
- **Cost.** Small. **Breaks** nothing.

### 8. re-runes: a resource of a module in Vue and Angular

- **Evidence.** Both ports found alone that a module-level resource is followed for ever once read, so
  `clear()` and `invalidate()` ask for pages that are not open. The Vue store gives each query without
  variables a source made up for it (`integrations/store-vue/src/store/shop.rune.ts:16-28`, `#on('/cart')`).
- **Verified.** `docs/resource.md` says so under "Lifetime and the frameworks". `docs/angular-limits.md` and
  `docs/vue-limits.md` do not mention it (searched), and those are the pages a port is written from.
- **Proposal.** First the docs: the sentence in both pages of limits. Then `resource(…, { on: () => boolean })`,
  "asked for only while this is true", in place of a made-up source: `{ on: () => router.path === '/cart' }`.
- **Cost.** Docs: minutes. The option: small. **Breaks** nothing.

### 9. torioki: a page that deletes what it shows

- **Evidence.** `integrations/angular/src/app/task.ts:157-169` and
  `integrations/nuxt/app/pages/tasks/[id].vue:21-27` name by hand what the delete drops, so that the open page
  does not ask for the deleted task and get a `404`, and drop the rest after the page is left.
- **Verified.** A write drops before it gives its answer, and `invalidates` is the only control
  (`docs/invalidation.md`). A query has no `stop()`; a `stream` has.
- **Proposal.** `query.stop()`: from then on the query hears no drop and keeps what it shows. Then
  `task.stop(); await send(client, remove)` with the usual rule.
- **Assumed.** That a source which turns to `null`, with `keepPrevious`, does not already do this. Not tried.

### 10. torioki: writes of a Next.js server action

- **Evidence.** `integrations/nextjs/components/action-form.tsx:29-33` drops two whole paths in the browser
  after every action. The review found that without it a user's own write was missing from kept answers.
- **Verified.** `docs/next.md` lists server actions under "Not tried".
- **Proposal.** In `torioki/next`: the client of the request collects what its writes dropped
  (`requestApi().dropped()`), the action returns it, and `useDrops(api, state)` applies it in the browser.
- **Cost.** Medium, for one framework. Rank it by how much Next.js matters to torioki.

### 11. Hino

- **One reader for a refusal.** An upload answers with a problem document and GraphQL with `errors`, so each
  store has two readers (`integrations/store-react/src/client.ts:17-32`). Verified: `problemIn` and
  `problemOf` exist in `src/client/shared.ts` and are not exported by `hinojs/client`. Proposal:
  `refusalOf(thrownOrResponse)` in `hinojs/client`, giving `{ status, message, reason?, issues }` for both.
  Small, breaks nothing.
- **A built single-page app beside the API.** `server.js` is written three times (54, 56 and 59 lines): static
  files with their cache headers, `index.html` for every other address, `404` under `/api`. Verified: nothing
  in `src/node` serves one. Proposal: `serveApp(app, { root, assets: '/assets' })` in `hinojs/node`.
- **Correction of the notes.** `listen` of the GraphQL client opens a cut stream again unless `retry: false`
  (`src/client/graphql.ts:863-914`, and `docs/graphql.md` says so). The note that the live stock "does not
  reconnect" is not what the source says. Not tried in a browser.

### 12. Smaller, and those that need a measurement first

- **torioki's size.** `fetch.js` is 15 kB of the 48 kB and `reactive.js` 11 kB (section 3). A tracker uses no
  retry, stream or time limit, and cannot leave them out. Assumed, not checked: that they can be split so that
  a bundler drops what a client's options never name. Measure before promising a number.
- **re-runes' first read of deep state** is six times Vue's (section 5). The cause was not looked for.
- **torioki's optional peers in a pnpm workspace.** Verified in `integrations/pnpm-lock.yaml`: three
  resolutions of `torioki@0.24.1` (lines 13745 to 13778), each with all of `next`, `nuxt`, `react`, `svelte`,
  `vue` and `@angular/core`, and three of `nuxt@4.7.1`. Only packages of their own for each framework end it;
  that is not worth it for a lockfile.
- **Docs of torioki for Vue.** `useApi.ts:39-41` awaits the client and then `answer.load()`. The notes say the
  query has no `current` without the second, and that the Nuxt task page crashed. Not checked in the source.
- **The apps.** Angular's `staleTime: 1000` (`angular/src/app/api.ts:14`) gives the cache away: with the stream
  it already has, a minute would bring it near Nuxt. Next.js loads torioki's chunk on the sign-in page, since
  the provider is in the root layout (`nextjs/components/providers.tsx`).

## 3. The size of the built browser code

**How.** `bundle-sizes.mjs` reads every `.js` and `.css` file under the folder that an app serves to browsers
and gzips each with `zlib` at level 9. It is all the code on disk, not what one page loads.

| App | JS files | JS minified | JS gzip | JS brotli | CSS gzip |
| --- | ---: | ---: | ---: | ---: | ---: |
| tracker, SvelteKit (control) | 23 | 151,300 | 60,056 | 53,707 | 1,183 |
| tracker, Next.js | 17 | 693,260 | 221,367 | 191,929 | 1,186 |
| tracker, Nuxt | 13 | 304,405 | 113,751 | 100,661 | 1,190 |
| tracker, Angular | 1 | 345,418 | 112,441 | 98,865 | 1,146 |
| store, SvelteKit (control) | 48 | 175,240 | 74,034 | 65,620 | 2,585 |
| store, React | 1 | 390,161 | 117,849 | 101,783 | 1,928 |
| store, Vue | 1 | 196,611 | 64,162 | 57,474 | 1,928 |
| store, Angular | 1 | 304,878 | 92,528 | 81,800 | 1,898 |

Script files that the first page of the flow asked for, gzip: tracker 52,023 (SvelteKit), 174,835 (Next.js),
107,648 (Nuxt), 112,441 (Angular); store 46,221 (SvelteKit), and the whole file for the three others.

**How much of it is each library.** Two methods:

1. **By source map** (`by-source.mjs`). The app is built once more with source maps into the scratchpad
   (`vite build --sourcemap --outDir …`, `ng build --source-map --output-path …`); the file has the size of the
   real one. Each byte goes to the package of the last mapping before it. "Adds" is the gzip of the file minus
   the gzip of the file with the library's bytes cut out.
2. **Bundled alone** (`lib-alone.mjs`), for Next.js and Nuxt, whose builds give no source map without a change
   of config: esbuild minifies exactly the names that the app imports, with the framework external. For the
   Angular tracker it gives 48,072 bytes and 18,980 gzip against 48,466 and 18,538 by source map: within 3 %.

| App | Library | Minified | Share of the JS | Gzip it adds | Share of the gzip | The app's own code |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| tracker, Angular | torioki | 48,466 | 14.0 % | 18,538 | 16.5 % | 23,357 |
| tracker, Next.js | torioki | 44,282 (its chunk) | | 16,340 (its chunk) | | |
| tracker, Nuxt | torioki | 46,973 (alone) | 15.4 % | 18,539 (alone) | 16.3 % | |
| store, React | re-runes | 48,658 | 12.5 % | 14,951 | 12.7 % | 94,905 |
| store, Vue | re-runes | 32,968 | 16.8 % | 10,552 | 16.4 % | 69,004 |
| store, Angular | re-runes | 42,072 | 13.8 % | 13,649 | 14.7 % | 101,024 |

The Next.js row is the one chunk that holds `ToriokiError`; it may hold a little that is not torioki.

Where the bytes are, minified:

| torioki, Angular tracker | Bytes | | re-runes | React | Vue | Angular |
| --- | ---: | --- | --- | ---: | ---: | ---: |
| `fetch.js` | 14,971 | | core: the graph and the proxies | 19,316 | 16,242 | 19,011 |
| `reactive.js` (queries) | 11,388 | | core: `resource`, groups and the rest of `reactivity` | 14,476 | 14,427 | 18,278 |
| `cache.js` | 5,030 | | the framework's package | 13,641 | 1,965 | 4,627 |
| `client.js`, `network.js`, `memory.js` | 10,126 | | | | | |
| `angular.js` | 2,497 | | | | | |
| the rest | 4,454 | | | | | |

torioki without any query (`createClient`, `ToriokiError`) is 33,393 bytes, 12,987 gzip.

**What it says.** torioki is large beside a small app: 48 kB against the tracker's own 23 kB. re-runes in Vue
sits beside Vue's own reactivity (`@vue/reactivity`, 16,731 bytes) and does not replace it: 30,844 bytes of
core for a package of 2 kB.

**What it does not say.** The size of a whole bundle compares frameworks: `react-dom` is 206 kB minified and
Vue's runtime 66 kB. Only the second table is about the libraries. It is also not what a visitor downloads:
Nuxt, Angular and the three stores, started with `pnpm start`, send their scripts uncompressed.

## 4. Requests for the same flows

**How.** `flows.mjs <app>` starts the app from its build on a port of its own with an empty database, drives
one fixed flow in Edge through Playwright with the locators of the browser tests, and after each step waits
until the page has asked for nothing for 1.2 seconds. For each step it writes down what the browser asked for,
by kind, and **how often the API answered, whoever asked**: the app is started with
`NODE_OPTIONS=--import count-api.mjs`, which wraps `fetch` of the Hino app that `tracker-api` and `store-api`
keep on `globalThis`. A call that a server makes in its own process is counted like one from a browser. The
stores with re-runes do not keep their API there, and all their calls come from the browser, so for them the
browser's count is the API's. One run for each app.

### The tracker

One person: sign up, a project, two tasks, a task moved, the filter set and cleared twice, a task opened, saved
and commented, links between board, settings and task, the board loaded anew, a task that somebody else adds,
the list of projects, sign out.

Answers of the API, without the event stream:

| Part of the flow | SvelteKit (control) | Next.js | Nuxt | Angular |
| --- | ---: | ---: | ---: | ---: |
| Six writes of the user | 24 | 46 | 29 | 29 |
| Four changes of the filter | 8 | 1 | 1 | 4 |
| Seven links between pages | 13 | 13 | 3 | 19 |
| The rest: two cold pages, sign-up, a write from elsewhere, sign-out | 13 | 12 | 11 | 13 |
| **All 22 steps** | **58** | **72** | **44** | **65** |

What the browser sent:

| | SvelteKit (control) | Next.js | Nuxt | Angular |
| --- | ---: | ---: | ---: | ---: |
| Requests without assets, prefetches and streams | 31 | 39 | 41 | 62 |
| of them calls of `/api` | 2 | 19 | 39 | 60 |
| of them data requests of the framework | 27 | 16 | 0 | 0 |
| Prefetches of links | 0 | 30 | 0 | 0 |
| Event streams opened | 18 | 2 | 2 | 8 |
| Bytes of the answers on the wire, without assets | 22,648 | 58,623 | 15,116 | 24,929 |
| HTML of the board, bytes and gzip | 5,996 / 1,772 | 12,095 / 3,079 | 4,731 / 1,671 | 8,177 / 2,953 |

- **A write loads twice.** "Add a task": the control answers 4 calls (the write, `me`, project, tasks). Nuxt
  and Angular answer 5: the write, project and tasks, and project and tasks again. A write that somebody else
  makes costs one load, as it should.
- **In Next.js a write on the board costs 8**: the write, three calls for the page that the server action
  draws again, and project and tasks twice from the browser. As `docs/next.md` of torioki has it, the page that
  the action brings comes with new answers, so both loads of the browser repeat it. A write on the task page
  costs 8 too: the write, the action's page (3), the page fetched again on the change event (3), and a prefetch.
- **The cache pays where answers are kept.** Nuxt keeps them a minute and a stream drops them: 4 calls for the
  filter and the links together, against 21 in the control. Angular keeps them a second: 23, more than the
  control, since each link also asks `/api/me` for its guard.
- **In Next.js torioki saves the filter and nothing else**: the other pages are drawn by the server for every
  link, as before.

What it does not allow one to conclude:

- **Not what torioki changed in Next.js and Nuxt.** The control is another framework; the two trackers as they
  were before torioki were not measured.
- **Not time.** A call inside the server's process costs no network. The control's 58 answers are nearly all
  such calls; of Nuxt's 44, 39 cross the network. The flow was not timed: the machine was busy.
- **Not another flow.** More reading favours the cache; a user who mostly writes pays the second load each time.
- The control's 18 streams are its own doing: it opens the stream anew after each reload of its data.

### The store

One visitor: home, search, a product, into the cart, two of it, to the checkout as a guest, sign in, order and
pay until "Paid", the account, home, a category, the search and the product again, Back, home, sign out; then
the admin signs in, filters the stock, changes it, and the shop page of that product is loaded.

| | SvelteKit (control) | React | Vue | Angular |
| --- | ---: | ---: | ---: | ---: |
| Operations that the API answered, without subscriptions | 43 | 29 | 29 | 29 |
| of them in the seven steps with a mutation | 22 | 11 | 11 | 11 |
| of them for Back and "home again", pages seen before | 3 | 0 | 0 | 0 |
| Subscriptions opened (`stockChanged`) | 0 seen | 3 | 3 | 3 |
| Requests of the browser without assets | 30 | 34 | 34 | 34 |
| Bytes of the answers on the wire, without assets | 153,747 | 81,503 | 81,517 | 82,457 |
| HTML of the home page, bytes and gzip | 35,451 / 3,711 | 403 / 265 | 403 / 266 | 846 / 504 |

- **A mutation costs one operation with re-runes and three in the control.** "Add to the cart": the control
  runs `AddToCart`, then `Layout` and `ProductDetails` again; the stores with re-runes send `AddToCart` and
  write its answer into the cart and the header.
- **The three ports send the same operations at every step.** Whatever differs between them, it is not what
  they ask the API.
- **Home and the search were asked for again** after the order, in all three: the checkout invalidates the
  group `products` (home is kept for a minute, which may also have passed). That is right, and it is the price
  of a group that wide.

What it does not allow one to conclude: that the stores with re-runes are faster. The control sends the home
page as 35 kB of HTML with the content in it; the others send 403 bytes, then 64 to 118 kB of script, then two
operations. Nothing here measured when a visitor first sees a product. The control's live stock was not seen
by this count.

## 5. What the libraries cost at run time

### torioki

`bench-torioki.mjs`, Node 26.15.1, a `fetch` that answers at once with 20 tasks (1,821 bytes of JSON). The
median of 7 rounds of 5,000 calls:

| One call | Microseconds |
| --- | ---: |
| `fetch` alone, and `response.json()` | 9.1 |
| torioki with `cache: false` | 14.0 |
| torioki, cached, an answer not kept yet (asked for and stored) | 54.9 |
| torioki, cached, a kept answer (nothing sent) | 25.7 |
| `api.known()`, what a query reads at its first render | 3.2 |
| One `POST` that drops 200 kept answers | 228 |

Beside a request over a network this is nothing. It counts only where a server calls Hino in its own process
many times for one page: 0.05 ms a call. `dehydrate()` of the board's two answers is 3,847 characters for 3,642
of answers. The cost that matters is in section 4: the second load.

### re-runes

`bench-rerunes.mjs`, Node 26.15.1, `NODE_ENV=production`: `@re-runes/core` 0.15.0 beside `@vue/reactivity`
3.5.48 and plain objects. The median of 7 rounds, microseconds. Another job ran on the machine, so read the
ratios.

| Work | Plain | re-runes | Vue |
| --- | ---: | ---: | ---: |
| Make a deep state of 1,000 objects and read each field once | 35 | 5,861 | 981 |
| Read 2 fields of each of 1,000 objects that exist | 1.2 | 579 | 532 |
| One write, and an effect that reads the 1,000 objects again | 0.7 | 504 | 454 |
| One write through 10 derived values to an effect | | 1.14 | 0.44 |
| `resource()`: make one | | 2.3 | |
| `resource.set()` with one effect that reads it | | 1.6 | |

Without `NODE_ENV=production` the first row is 7,777 for re-runes. After the first read a deep state of
re-runes is within 10 to 15 % of Vue's. The stores never wrap an answer: a `resource` holds it as it is
(`docs/resource.md`, "Reading the result"), and they keep resources in `$state.raw`.

Not measured: the time of scripts in a browser over the store's flow. The browser's counters were read after
the last page load only, which says nothing about the flow.

## 6. How each library was to use

### torioki: what the apps wrote around it

1. **The status of a page that the server renders** (suggestion 3). Angular's resolver,
   `integrations/angular/src/app/loading.ts:57-78`:

   ```ts
   if (takesOver()) return transfer.get(FAILED, undefined)
   try {
     await load((call) => send(client, call), route)
     return undefined
   } catch (error) {
     const status = statusOf(error) ?? 500
     if (status === 500) console.error(error)
     if (response) {
       response.status = status
       transfer.set(FAILED, status)
     }
     return status
   }
   ```

   Nuxt, `integrations/nuxt/app/composables/useApi.ts:35-45`:

   ```ts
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
   ```

2. **A typed call, split into URL and options** (suggestion 7), `integrations/angular/src/app/api.ts:29-30`:

   ```ts
   export const send = <T>(client: Client, { url, ...call }: ClientRequest<T>, options?: ClientOptions) =>
     client<T>(url, { ...call, ...options })
   ```

   and `integrations/nextjs/lib/api.ts:26`:
   `type Asked<T> = { url: string; method: string; headers: Record<string, string>; '~data'?: T }`.
3. **The change stream** (suggestions 1 and 6): `nextjs/lib/follow.ts`, `nuxt/app/utils/follow.ts`,
   `angular/src/app/page.ts:22-31`.
4. **A server action's write** (suggestion 10), `integrations/nextjs/components/action-form.tsx:31-33`:

   ```ts
   useEffect(() => {
     if (pending) return () => void api.invalidate(CHANGING)
   }, [pending])
   ```

5. **A page that deletes what it shows** (suggestion 9), `integrations/nuxt/app/pages/tasks/[id].vue:21-27`:

   ```ts
   async function remove() {
     stopLive()
     // Not the task itself, until this page has gone: it would ask for what is not there.
     await typed(client, ['/api/projects']).tasks.remove({ params: { id } })
     await navigateTo(`/projects/${projectId}`)
     await client.invalidate('/api/tasks')
   }
   ```

6. **Two kinds of error.** Angular maps torioki's error to Hino's `ClientError` (`angular/src/app/api.ts:18-22`);
   Next.js tests for both (`nextjs/lib/api.ts:41`).

**What was easy.** One line gives each request on a server a client of its own, with the calls kept in the
process: `provideTorioki({ client: api, server: { fetch } })` (`angular/src/app/app.config.server.ts:16`),
`requestClient({ … })` (`nextjs/lib/api.ts:15-20`), `modules: ['torioki/nuxt']`. A typed call of Hino is the
source of a query with nothing between them (`angular/src/app/project.ts:83`). `keepPrevious: true` for a
filter (`nextjs/components/board.tsx:20-22`).

**Faults that the trial and the reviews found.**

| Fault | Did torioki allow it, could it have prevented it |
| --- | --- |
| A `request()` of Hino's client was never handed to the browser (the trial) | A defect of torioki, fixed in 0.24.1 (commit `c611fb8` there) |
| A client of a module whose `fetch` adds the cookie gave one user the other's list (the trial) | Allowed. The docs now say to use the clients of a request only; nothing refuses the other |
| Angular: one failed reload in the background replaced the open page and lost unsaved text | The app's: it took any `error` for "gone". The fix is `refused()`, `loading.ts:42-48`. Suggestion 3 would give the status that it needs |
| Next.js: a user's own write was missing from kept answers when the stream did not deliver | Allowed: a server action's write is unknown to the browser's client. Suggestion 10 |
| Next.js: the search box kept its text after Back; no test had a second person on one tab | The app's and the tests' |

No answer of one user reached another in the reviews of the trackers (PLAN, M51; not checked again here).

### re-runes: what the apps wrote around it

1. **Is the answer still for the one who asked, and the newest?** (suggestion 2)
   `integrations/store-react/src/store/actions.ts:21-38`, the same in the other two:

   ```ts
   export function asker() {
     const mine = session.visit;
     return () => mine === session.visit;
   }

   /** The number of the newest mutation of the cart. */
   let cartChange = 0;

   function cartAsker() {
     const isHere = asker();
     cartChange += 1;
     const mine = cartChange;
     return () => isHere() && mine === cartChange;
   }
   ```

2. **Whose data it is** (suggestion 5): `session.rune.ts:58-69` (`seen`), called from every fetcher of a
   visitor's query (`shop.rune.ts:34-38`, `:45-48`, `:55-58`), and `instance.rune.ts:10-14`:

   ```ts
   window.addEventListener('pageshow', (event) => {
     if (!event.persisted) return;
     visitor.clear();
     void shop.session.layout.invalidate();
   });
   ```

3. **A query without variables** (suggestion 8). React keeps them as fields of the root object and explains
   why (`shop.rune.ts:16-21`); Vue makes a source up (`store-vue/src/store/shop.rune.ts:16-28`).
4. **The store layer, three times** (suggestion 4).
5. **The live stock**: `store-react/src/store/live-stock.rune.ts`, 33 lines around `gql.listen`.

**What was easy.** A query is one expression, typed from the document (`shop.rune.ts:24-30`). `resourceGroup`
took the lists of resources out of the mutations: `groups.ts` is 20 lines, and a mutation says
`void products.invalidate()`. The table of what each mutation drops (`store-react/README.md`) fits in 13 rows.
The trial's code ran unchanged on 0.15.0 (the notes; not checked).

**Faults that the reviews found.**

| Fault | Did re-runes allow it, could it have prevented it |
| --- | --- |
| A late answer of an older cart mutation over a newer one | Allowed by `set()`. Suggestion 2 prevents it |
| The previous visitor's name after a change of session in another tab | Allowed. Suggestion 5 covers a `clear()` in the other tab, not a session changed elsewhere |
| Back after sign-out showed an admin page from the back/forward cache | Allowed. Suggestion 5. Playwright switches that cache off, so no test could see it |
| An admin who lost the role saw the old lists | The app's model of "who is the visitor"; fixed in React after both ports were made |
| Angular: an effect that works in React aborted the next page's query; two navigations in one render kept the old component | Angular's timing with re-runes; `angular-limits.md` was not checked for it |
| Vue and Angular: `clear()` asked for pages that are not open | Documented in `resource.md`, missing in the two pages of limits. Suggestion 8 |

No data leaked between visitors in the two ports (the notes; not checked again here).

## 7. How the work went

**What paid off.**

- **A trial before each set of apps.** The trial of M51 found torioki's hand-over defect before three apps were
  built on it. The trial of M52 gave re-runes `update()`, `for` and groups before three stores needed them.
- **Reviews by another model, with a question.** "Whose answer is kept" found the faults of section 6, which no test had.
- **One browser test for every app of a kind.** Four trackers and four stores pass the same spec, so this audit
  could drive all eight with the same locators.
- **React first as the model**, with the table of what each mutation drops.

**What did not.**

- **The ports started before the model's review ended.** The Vue and Angular stores were committed at 16:50
  and 16:52, the review's fixes of the React admin at 16:53 (`a521b2a`, `ec6975f`, `6281c5a`). Both ports then
  lacked the role in "who is the visitor" and needed a second round.
- **Next.js with torioki.** The API answers 24 % more calls than in the control, for a filter that is kept.
  The trial had said that server-drawn pages gain little; the step was built as planned all the same.
- **The second load was noted and not measured.** `e2e/cache.spec.ts` asserts what the filter saves, and
  nothing asserts what a write costs. A count of the whole flow would have shown the 10 of 29 on the first day.
- **A feature of the library went unused.** `followChanges` was there; three apps took `watchProject`, which
  the control had, and two wrote 46 and 49 lines around it.
- **Process**, from the notes and not checked: a commit message that said CI ran a test it did not run, a
  command without its folder, findings sent to the reviewer in place of the builder, two lockfiles merged into
  a broken one.

**What to do differently.**

1. Port only after the model's review is merged.
2. Give each app with a cache a test of its requests for a write, not only for a read.
3. Before an app writes a helper around a library, search the library's docs for it, and say in the notes
   why it was not used.
4. Measure a step's gain in the trial, and drop the step when the trial says there is none.
5. Run the tests of Back in a browser that keeps the page, for every app with a sign-out.

## 8. The notes, checked

| Claim of `AUDIT-APPS-NOTES.md` | Found |
| --- | --- |
| After a write a query on screen usually loads twice | Confirmed and measured, in all three apps |
| Next.js: the cache is of use only where a page is a client component | Confirmed: links cost what they cost in the control |
| A `staleTime` above a few seconds was safe only with a change stream | Consistent with the counts: Nuxt a minute, Angular a second |
| The optional `nuxt` peer is installed for an Angular app too | Confirmed in the lockfile: three resolutions of torioki and of Nuxt. The 4,700 lines were not counted |
| The Angular tracker has about 40 lines for the page's status | `loading.ts` is 85 lines; about 35 of them are that |
| The live stock does not reconnect after a dropped stream | **Not what Hino's source says**: `listen` opens a cut stream again |
| `angular-limits.md` does not say that a module-level resource is never stopped | True of that page, but `resource.md` says it |
| re-runes has nothing for a page restored by Back | True of 0.15.0. An edit of `docs/graphql.md`, not committed, adds a recipe |
| The trial: 21 requests against 18 | Not measured again. On this flow the stores as built send 29 against the control's 43 |

Not verified in this audit: the line counts of the notes; torioki's Vue `load()` claim and the Nuxt crash;
Angular's NG8118 with `$derived`; what a browser other than Edge does; whether a session renewed while a server
renders reaches the browser; the time of any flow; the builds of Next.js and Nuxt before torioki. The request
counts are one run each.

## 9. The scripts

In `D:\work\hino\.claude\audit-apps-scripts\`, with their raw results; a folder of this machine that is not committed:

| File | What it does |
| --- | --- |
| `bundle-sizes.mjs` | `node bundle-sizes.mjs D:/work/hino/integrations`: the sizes of section 3 |
| `by-source.mjs` | `node by-source.mjs <source-map package> <folder>`: bytes by package; `DETAIL=1` by file |
| `lib-alone.mjs` | `node lib-alone.mjs D:/work/hino/integrations`: torioki bundled alone, as each tracker imports it |
| `flows.mjs`, `count-api.mjs` | `BROWSER_CHANNEL=msedge node flows.mjs <app> [port]`: one flow, written to `flows-<app>.json` |
| `flows-table.mjs`, `assets.mjs` | `node flows-table.mjs sveltekit nextjs nuxt angular`: the tables; `DETAIL=1` lists every call |
| `bench-torioki.mjs`, `bench-rerunes.mjs` | The two tables of section 5; the second with `NODE_ENV=production` |

The results are beside them: `flows-*.json`, `table-tracker.txt`, `detail-tracker.txt`, `table-store.txt`,
`detail-store.txt`, `bundle-sizes.json`. The scratchpad is temporary: copy the folder if the numbers are to be
measured again later.

## The React tracker with re-runes and torioki together (M53, 6b)

Measured on 2026-12-30 on the builds of that day: the new single-page tracker (`integrations/react` on
`integrations/tracker-client`: torioki 0.30.0 inside re-runes 0.17.1) beside the four trackers. The method is
that of sections 3 and 4. The sections above are not rewritten.

**Commands.** The scripts are those of section 9, copied into a scratch folder
(`…/scratchpad/r7`, temporary) with these changes: `flows.mjs` knows `react` (`server.js` with `.env.example`,
as `pnpm start`) and waits for `/api/me` in place of `/sign-in`; `bundle-sizes.mjs` knows `react/dist`.
`parts.mjs` (the parts of the flow) and `loc.mjs` (lines) are new.

```
BROWSER_CHANNEL=msedge node flows.mjs <react|sveltekit|nextjs|nuxt|angular> <port>   # one at a time
node flows-table.mjs sveltekit nextjs nuxt angular react      # requests by step; DETAIL=1 lists the calls
node parts.mjs sveltekit nextjs nuxt angular react            # parts of the flow, me / other GETs / writes
node bundle-sizes.mjs D:/work/hino/integrations               # all .js and .css of the client folder, gzip -9
node assets.mjs sveltekit nextjs nuxt angular react           # scripts asked for by the first page, gzip -9
node loc.mjs                                                  # lines
```

### Requests for the same flow

Answers of the API without the event stream, the 22 steps of section 4. React is a single-page app and its API
is not the instance that `count-api.mjs` wraps (`server.js` calls `startTracker`), so its number is what the
browser sent to `/api`, as for the stores with re-runes, plus 1: the task "somebody else adds" is written by
the test and not by the page, and the server's count of the others has it. The other four are counted on the
server.

| Part of the flow | SvelteKit | Next.js | Nuxt | Angular | React |
| --- | ---: | ---: | ---: | ---: | ---: |
| Six writes of the user | 24 | 61 | 19 | 19 | 19 |
| Four changes of the filter | 8 | 1 | 1 | 1 | 1 |
| Seven links between pages | 13 | 24 | 11 | 10 | 10 |
| The rest: two cold pages, sign-up, a write from elsewhere, sign-out | 13 | 25 | 12 | 13 | 10 |
| **All 22 steps** | **58** | **111** | **43** | **43** | **40** |
| The same in section 4 (2026-12-29) | 58 | 72 | 44 | 65 | |

| What the browser sent | SvelteKit | Next.js | Nuxt | Angular | React |
| --- | ---: | ---: | ---: | ---: | ---: |
| Requests without assets, prefetches and streams | 31 | 37 | 40 | 40 | 41 |
| of them calls of `/api` | 2 | 17 | 38 | 38 | 39 |
| of them data requests of the framework | 27 | 16 | 0 | 0 | 0 |
| Prefetches of links | 0 | 30 | 0 | 0 | 0 |
| Event streams opened | 18 | 2 | 2 | 2 | 2 |
| Bytes of the answers on the wire, without assets | 22,667 | 56,856 | 13,716 | 18,671 | 7,527 |
| HTML of the board, bytes / gzip | 6,015 / 1,775 | 12,049 / 3,077 | 4,936 / 1,713 | 8,201 / 2,963 | 403 / 262 |

One run for each app; React and Next.js were run twice (40 and 40; 111 and 112).

### The size of the built code

| App | JS files | JS minified | JS gzip, total | JS gzip, first page | CSS gzip |
| --- | ---: | ---: | ---: | ---: | ---: |
| SvelteKit | 23 | 151,530 | 60,175 | 52,142 | 1,183 |
| Next.js | 17 | 706,547 | 226,246 | 153,580 | 1,186 |
| Nuxt | 13 | 318,750 | 119,867 | 111,921 | 1,190 |
| Angular | 1 | 359,819 | 117,873 | 117,873 | 1,146 |
| React | 1 | 369,609 | 116,751 | 116,751 | 1,183 |

"Total" is every `.js` file of the client folder. "First page" is the script files that opening `/sign-up` asked
for. Nuxt, Angular and React send them uncompressed with `pnpm start`. The share of each library in the React
bundle was not measured.

### Lines of the front ends

Rule: files that git tracks under the app, `.ts .tsx .js .mjs .svelte .vue .html`, without tests, `*.d.ts`, the
`*.config.*` files in the app's root, CSS, JSON and documents. "Code" leaves out blank lines and lines that are
only a comment.

| Folder | Files | Lines | Code |
| --- | ---: | ---: | ---: |
| `sveltekit` | 25 | 641 | 556 |
| `nextjs` | 22 | 871 | 726 |
| `nuxt` | 24 | 649 | 527 |
| `angular` | 18 | 946 | 799 |
| `react` (pages, components, `server.js`, `index.html`) | 13 | 636 | 586 |
| `tracker-client/src` (shared with the Vue and Angular checks) | 13 | 539 | 377 |
| `react` and `tracker-client/src` | 26 | 1,175 | 963 |

### torioki's `query` beside `resource`

| Form | In the app | Lines in the app | Requests in the flow |
| --- | --- | --- | --- |
| `query` of `bind(api)` | 6, all reads of data | about 40 for the six declarations; `shown()` 3 lines on each of 4 pages; `stop()` and `refetch()` around the delete of a project and of a task, about 8 lines each | 21 `GET` |
| `resource` of re-runes | 1, who is here (`session.rune.ts:29`) | about 10: the declaration (3), `check()` with its one-second limit (7) | 10 `GET /api/me` |
| `resource` of `bind(api)` | none | not measured | not measured |

The other 8 requests that the browser sent are writes. The bound `resource` is not measured because the app has none: it
asked `/api/me` again on `api.invalidate()`, which is called because of that answer (`session.rune.ts:19`), and
none was put in for show. The first two rows are different reads, so their requests are not a comparison of the
two forms. What a data read would cost as a plain `resource` was not built or measured.

### What the numbers say

- On this flow React asks the API the least, 40 times, close to Nuxt and Angular with 43.
- Angular went from 65 to 43 and Nuxt from 44 to 43: a write no longer loads twice (29 to 19 on the six
  writes), and Angular keeps its answers for longer.
- A change of page asks `/api/me` once in Nuxt, Angular and React.
- React is 3 below Angular because it does not ask who is here after a sign-up (1) or a sign-out (2).
- **Next.js went from 72 to 111.** 54 of the 111 are `GET /api/me`: `nextjs/proxy.ts:13` asks it for every
  request it sees, prefetches too, since the renewed session is passed to the browser (commits bb6c678 and
  aa45ae2, after section 4 was measured). These calls stay in the server's process. This was not looked at
  further.
- SvelteKit, the control, is at 58 as before, so the flow and the count are the same as in section 4.
- The React bundle is about as large as the Angular one; React and its DOM are most of it, as in the store.
- The React front end with the shared package is 1,175 lines, more than each of the four trackers. The pages
  alone are 636. The shared package is written once for three frameworks.
- The counts do not say which app is faster. Nothing was timed.

## Counted again after step 6 (M53, step 7)

Measured on 2026-12-30 on `integrations/` with torioki 0.31.1 and `@re-runes/*` 0.19.0 (commit 583e822, and the
change of `nextjs/proxy.ts` described below). The method is that of section 4. "Audit" is section 4, on torioki
0.24.1 and `@re-runes/*` 0.15.0. The sections above are not rewritten.

**Commands.** The scripts of 6b, unchanged, run from a scratch folder; `store-parts.mjs` (the store table) is new.
They are kept in `.claude/audit-apps-scripts/7/` with the results.

```
pnpm build                                                  # in integrations/
BROWSER_CHANNEL=msedge node flows.mjs <app> <port>          # one at a time; all nine apps
node store-parts.mjs store store-react store-vue store-angular
node flows-table.mjs sveltekit nextjs nuxt angular react    # requests by step; DETAIL=1 lists the calls
node parts.mjs sveltekit nextjs nuxt angular react          # parts of the flow
```

### The store

Each cell is audit, then now. One run for each app.

| | SvelteKit (control) | React | Vue | Angular |
| --- | ---: | ---: | ---: | ---: |
| Operations that the API answered, without subscriptions | 43, 43 | 29, 29 | 29, 29 | 29, 29 |
| of them in the seven steps with a mutation | 22, 22 | 11, 11 | 11, 11 | 11, 11 |
| of them for Back and "home again" | 3, 3 | 0, 0 | 0, 0 | 0, 0 |
| Subscriptions opened | 0, 0 | 3, 3 | 3, 3 | 3, 3 |
| Requests of the browser without assets | 30, 30 | 34, 34 | 34, 34 | 34, 34 |
| Bytes of the answers on the wire, without assets | 153,747, 153,328 | 81,503, 81,755 | 81,517, 81,552 | 82,457, 82,448 |
| HTML of the home page, bytes / gzip | 35,451 / 3,711, 35,383 / 3,717 | 403 / 265, 403 / 264 | 403 / 266, 403 / 264 | 846 / 504, 846 / 503 |

Nothing changed. The three ports send the same number of operations at every step.

### The trackers

API answers without the event stream. Next.js has two columns: as step 6 left it, and with the change of its
proxy. React is not in the audit; its "before" is the count of 6b, and its number is counted from the browser, as
there.

| Part of the flow | SvelteKit | Next.js audit | Next.js step 6 | Next.js now | Nuxt audit, now | Angular audit, now | React 6b, now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Six writes of the user | 24, 24 | 46 | 61 | 53 | 29, 19 | 29, 19 | 19, 19 |
| Four changes of the filter | 8, 8 | 1 | 1 | 1 | 1, 2 | 4, 1 | 1, 1 to 2 |
| Seven links between pages | 13, 13 | 13 | 24 | 21 | 3, 12 | 19, 10 | 10, 10 to 11 |
| The rest | 13, 13 | 12 | 25 | 14 | 11, 12 | 13, 13 | 10, 10 |
| **All 22 steps** | **58, 58** | **72** | **111** | **89** | **44, 45** | **65, 43** | **40, 40 to 42** |

| What the browser sent | SvelteKit | Next.js audit, now | Nuxt audit, now | Angular audit, now | React 6b, now |
| --- | ---: | ---: | ---: | ---: | ---: |
| Requests without assets, prefetches and streams | 31, 31 | 39, 37 | 41, 42 | 62, 40 | 41, 41 to 43 |
| of them calls of `/api` | 2, 2 | 19, 17 | 39, 40 | 60, 38 | 39, 39 to 41 |
| of them data requests of the framework | 27, 27 | 16, 16 | 0, 0 | 0, 0 | 0, 0 |
| Prefetches of links | 0, 0 | 30, 30 | 0, 0 | 0, 0 | 0, 0 |
| Event streams opened | 18, 18 | 2, 2 | 2, 2 | 8, 2 | 2, 2 |
| Bytes of the answers on the wire, without assets | 22,648, 22,671 | 58,623, 56,733 | 15,116, 14,349 | 24,929, 18,671 | 7,527, 8,137 |

One run for SvelteKit and Angular, two for Next.js now (89 and 89), four for Nuxt (45 each time) and for React
(42, 40, 40, 42).

**What got worse.**

- **Nuxt: links between pages 3 to 12, all 22 steps 44 to 45.** A change of page now asks `/api/me` (step 6, so
  that a tab notices who signed in in another one). The writes that no longer load twice (29 to 19) hide it in the
  total.
- **Nuxt, and React in two runs of four, ask twice more than on the day of 6b** (43 to 45, 40 to 42): "clear the
  filter" asks for the list again, and "open a task" for the project. Between the two counts the apps moved from
  torioki 0.30.0 to 0.31.1, and React varies from run to run on the same build. The cause was not found.
- **Next.js: 72 to 89**, after the change below. See the next part.
- The JavaScript of the first page (`/sign-up`, gzip) grew in Nuxt from 108.8 to 113.2 kB and in Angular from
  113.6 to 119.1 kB. Versions of the frameworks and of the libraries both moved; the shares were not measured.

### Next.js: the proxy and what a link loads ahead

In step 6 the tracker went from 72 to 111, and 54 of the 111 were `GET /api/me`, which `nextjs/proxy.ts` makes in
the server's process for every request with a session cookie, the 30 prefetches included (22 of them with a
cookie).

**Changed:** the proxy's matcher leaves out a request with `next-router-prefetch: 1`. Now 89, and 32 of them are
`GET /api/me`; the other 57 calls are the same as before, and so is what the browser sends.

**Why it is safe.** A new cookie in the answer to a prefetch would reach the browser like any other. What matters
is that a renewal which nobody can pass on must not happen: a server component cannot set a cookie. With no
`loading.js` and without Partial Prefetching, Next.js renders nothing of a dynamic page for such a prefetch
(`docs/app/guides/prefetching.md` of the installed Next.js), so it does not ask the API and nothing renews. The
count agrees: the 22 prefetches took away 22 calls of `/api/me` and no other call. The next page renews.

**What it rests on.** A `loading.js` would have the layout rendered ahead, which asks who is signed in: the session
would be renewed and the cookie lost. So would Partial Prefetching if it renders with the value `1`; other values
and a full prefetch (`prefetch={true}`, which sends no such header) still pass through the proxy. The test of
`e2e/session.spec.ts` that expected the prefetch itself to renew now expects no cookie from it, and the renewal on
the page that is opened after it. It prefetches `/projects` only, so a `loading.js` further down would not fail it.

What is left over 72 was not traced call by call. The proxy still asks once for each page, data request and server
action of a signed-in visitor, beside the call of the layout. That is the price of a session that reaches the
browser, and those calls stay in the server's process.

### What step 6 did to the audit's suggestions

| No. | Suggestion | Seen in the numbers |
| --- | --- | --- |
| 1 | No second load after one's own write | Yes in Nuxt and Angular: six writes 29 to 19. **No in Next.js**: a task added on the board still has project and tasks asked twice by the browser |
| 2 | `set()` knows its order and its visitor (`begin()`) | No: it corrects which answer is kept; the stores send 29 as before |
| 3 | The status of a page that a server renders | Not in requests of this flow, which opens no missing page. `angular/src/app/loading.ts` is 28 lines, from 85 |
| 4 | One rune file for three frameworks | Not in requests: the three stores share `store-client` and count the same |
| 5 | A group cleared on Back and in other tabs | No: the flow has one tab |
| 6 | `followChanges` for several pages | Yes: Angular opens 2 event streams, from 8 |
| 7 | `api.send(call)` | No: code, not requests |
| 8 | A resource asked only while `on` | Not seen: no use of `on` was found in `store-client` |
| 9 | `query.stop()` | Not measured: the flow deletes nothing |
| 10 | The drops of a Next.js server action | Not used: the apps keep a `<Drops>` of their own (`nextjs/components/change-form.tsx` says why); see 1 |
| 11 | `refusalOf`, `serveApp` | No: code, not requests |
| 12 | Angular's `staleTime`; torioki on the sign-in page of Next.js | Yes: Angular's filter 4 to 1 and links 19 to 10; the first page of Next.js loads 154.8 kB of JavaScript (gzip), from 176.0 |

Not measured again: the sizes of section 3 (6b has them for the trackers, before 0.31.1), the cost at run time of
section 5, and the time of any flow.
