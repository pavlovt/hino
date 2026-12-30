# Notes for the closing audit of M51 and M52

The owner asked on 2026-12-29: when all the applications are built, Fable 5.2 (high) writes a detailed audit of
how the work went, how re-runes and torioki performed in these applications (measured: requests, bundle sizes,
lines; and how they were to build with), and what it suggests to improve in each. These notes collect what was
found while building, as raw material. They are claims of the builders and reviewers, for the audit to check.

## torioki

- A `request()` of Hino's client was never handed from a server to the browser (`accept` counted as personal).
  Found by the trial of M51, fixed in 0.24.1.
- In a pnpm workspace the optional `nuxt` peer is installed for an Angular app too: a second resolution of Nuxt
  and about 4,700 lines of lockfile.
- After a write, the page's own live event drops the answers again, so a query on screen usually loads twice.
  Partly the tracker's: the event has `by`, and `watchProject` of `tracker-api` does not pass it on.
- A query reports no error on a server, so the Angular tracker has about 40 lines of its own for the page's
  status and its hand-over (`integrations/angular/src/app/loading.ts`).
- Vue: after `await client(url, call)` a query that is watched has no `current` yet; `await query.load()` is
  needed too. The docs do not say so, and the Nuxt task page crashed.
- A write drops answers at once, so a page that deletes what it shows asks for it again and gets a `404`.
  Worked around with `invalidates` per call. A way to drop later would help.
- `TypedSource<T>` cannot be split into `url` and options, so two apps declare a small type of their own.
- Next.js: the browser cache is of use only where a page is a client component (only the board became one).
- A `staleTime` above a few seconds was safe only with a change stream that drops what is kept.

## re-runes

- The trial (M61): 2,481 lines in 32 files against 2,364 in 61 for the SvelteKit store, and 21 requests against
  18 for one flow from home to sign-out, both measured before the fixes of its review.
- A mutation names the resources it makes old, up to 8 of 12. Forgetting one shows old data with no error.
  `resourceGroup()` in 0.15.0 is the answer to it; whether it is enough, the admin will show.
- What else M62 fixed is in the roadmap of re-runes.
- The trial's code ran unchanged on the published 0.15.0.

- The review of the React shop: a change of session in another tab left the previous visitor's name in the
  header, and a late answer of an older cart mutation overwrote a newer one. Ideas of the reviewer, from the
  source of re-runes: `set()` has no order, so a write opened before the request (`const write = cart.begin()`,
  later `write.set(answer)`) could refuse a late answer, shared by a group for a mutation that writes two
  resources; a `resourceGroup` could pass `clear()` to other tabs, or be cleared when an identity changes;
  `refetchOnFocus` does nothing with `staleTime: Infinity`, and it does not hear the focus of a window.

- The admin in React (step 3b): the table of what each mutation drops is in `store-react/README.md`. Asked
  whether re-runes could have prevented the two kept-data faults, the builder said: the change of session only
  in part (a group with an identity, and a refetch on focus that ignores `staleTime`), the late answer of an
  older mutation fully, with a ticket taken before a mutation and given to `set()`. A fetcher that learns that
  the visitor changed can only `clear()` its own group. The live stock does not reconnect after a dropped
  stream, as SvelteKit's `EventSource` does.
- Hino: an upload answers refusals with a problem document and GraphQL with `errors`, so a client needs two
  readers of refusals.

- Fable's review of the React admin: Back after sign-out brought an admin page back from the browser's
  back/forward cache, since a group of re-runes is cleared only in the document where the sign-out happens
  (a question for re-runes: should a group hear `pageshow`?). Playwright switches that cache off, so the tests
  could not see it.

- The Vue store (step 3c): a module-level resource is never stopped, so `clear()` and `invalidate()` refetch
  pages that are not open, and a query without variables needs a source made up for it
  (`store-vue/src/store/shop.rune.ts`). With that source, `set()` on a closed page keeps nothing without `for`.
  Wished for: "stop when unread", or `set()` into a key without a source. Not re-runes but Vue: typed text
  needs `:value.attr`, and a template has no `<title>`. Size: 3,117 lines without CSS, against 3,432 in React.

- The Angular store (step 3d): a module-level resource is followed for ever once read, so a new page does not
  refetch a stale answer and `clear()` refetches what nothing shows; `angular-limits.md` of re-runes does not
  say so. Both ports found this independently. A component is destroyed after the next page has started
  asking, so an effect that works in React aborted the next page's query. `ngc` does not run the rune
  transform, so `$derived(this.product().id)` with a required input fails the type check (NG8118);
  `$derived.by()` works. Size: 3,846 lines with `server.js`, against 3,481 in React without CSS.

- Fixing that: re-runes has nothing for a page restored from the back/forward cache; a module-level resource
  comes back with its old data and asks for nothing. An option to treat a restored page as stale, or a note
  under "Data that belongs to a user" in `resource.md`, would help every app. The same fault, older than
  these milestones, was in the SvelteKit tracker, whose pages had no `Cache-Control`.

- The reviews of the ports: in Angular, two navigations inside one render (A, B, A) keep the old component,
  because a rune field changes at once and Angular draws in a later task. Vue's review and Angular's port both
  lacked the role in "who is the visitor": they were ported before React got it, so a fix of the model has to be
  carried to each port by hand. No leak of data between visitors in either port.

## How the work went

- The trials before building paid: they found the hand-over defect of torioki before three apps were built on it.
- Fable's reviews of the trackers found no answer of one user reaching another. They did find: in Angular, one
  failed background reload replaced an open page and lost unsaved text; in Next.js, a user's own write was
  missing from kept answers when the change stream did not deliver, and the search box kept its text after Back;
  no test covered a second person on the same tab.
- A builder's commit message said CI ran its new test, and CI did not.
- Older, not of these milestones: Nuxt's pages sent no `Cache-Control`. Not verified: a session renewed while a
  server renders a page may not reach the browser, in all the trackers.
- A command suggested to the owner without its folder added torioki to Hino's own dependencies; it was undone.
- A message with review findings was sent to the reviewer in place of the builder; it was noticed and sent again.
- Git merged two pnpm lockfiles without a conflict into a broken one; the lockfile had to be rebuilt.

## What was awkward in 6b (the React tracker on tracker-client, and the Vue and Angular checks)

Raw notes of 2026-12-30, mostly from `NOTES.md`. "Fixed, unreleased" is in the local `main` of the library and on
neither npm nor its remote.

### torioki

- No framework-neutral entry: `bind`, `query`, `action` came only from `torioki/re-runes/react`, `/vue`,
  `/angular`, so a shared rune file had to name its framework. Fixed, unreleased (`torioki/re-runes`, c0d2be5,
  0.31.0; needs re-runes 0.19 and has `@re-runes/core` as an optional peer). Until then the apps have a marked
  `BRIDGE` alias: `tracker-client/src/api.ts:3`, `tracker-client/tsconfig.json:8`, `react/tsconfig.json:8`,
  `react/vite.config.ts:9`.
- After `api.invalidate()` a query loads its old source although the source is off by then: `load()` without
  `sync()` (`dist/reactive.js:678`). Seen in zoneless Angular after a new project (`projects.rune.ts:25-26`).
  A test is skipped by `testNamePattern` in `tracker-client/vitest.config.ts`. Being fixed by another session when
  this was written: check its commit.
- `/api/me` needs `cache: false`, or torioki gives the answer from before `clear()` again
  (`session.rune.ts:20,30`). Open.
- The bound `resource` of `bind(api)` asks `/api/me` again on `api.invalidate()`, so the app takes re-runes' plain
  `resource` for it (`session.rune.ts:19`). Open.
- A page that deletes what it shows calls `stop()` before and `refetch()` after a refusal by hand
  (`settings.rune.ts:40-46`, `task.rune.ts:59-65`). Open.
- Creating a project needs `invalidates: false`, then the navigation, then `api.invalidate` by hand, or the list
  is loaded for a page that goes (`projects.rune.ts:21-26`). Open.
- `action.run()` gives `undefined` for a failure and for a write that returns nothing, so the app returns `true`
  itself to tell them apart (`submission.rune.ts:45`). Open.
- A bound `action` has no neutral type to import. Open.
- A refused board tries its change stream 2 or 3 times. Open.
- Back after a sign-out got `/api/me` from the browser's own cache: `tracker-client` sends every request with
  `cache: 'no-store'` (`api.ts:10`). Found by V1. Not looked into whether torioki should do it.

### re-runes

- A value read through `createSubscriber` is never subscribed to when it sits in a `$state.raw` field of a rune
  class (React only; torioki's `query` and `action` are made so). Fixed, unreleased (7cdbe59). Workarounds with
  `WORKAROUND`: `submission.rune.ts:28`, `member-page.rune.ts:44`. The workaround renders only the component that
  made the instance, so a `memo` child or a child that gets the instance stays old. Not followed after the fix: a
  query in `$state` and not `$state.raw`, a class getter that calls `subscribe()` itself, an object of a class
  without runes.
- The same with React Compiler: a `$derived` of a page read in the JSX stays one answer behind, since the compiler
  keeps what it computed for the same `page` object (`react/src/pages/BoardPage.tsx:14`). No unit test sees it:
  `writes.test.ts` reads `columns` from the instance; the browser test "two people work on a project" caught it.
  Being tested against 7cdbe59 by another session when this was written.
- No Vite plugin for Angular, only builders of the Angular CLI, so vitest got a small one of its own
  (`tracker-client/vitest.config.ts:8`). Open.
- `Router` has no `render` hook, which `store-angular` needed. Open.

### Build and tools

- pnpm gave the app and torioki a copy of `@re-runes/*` each (their peers differ). React and Vue need
  `resolve.dedupe` (`react/vite.config.ts:15`, `tracker-vue/vite.config.ts:13`); Angular's builder has no `dedupe`,
  so `tracker-angular/tsconfig.json:6-13` pins torioki and `@re-runes/angular` with `paths`. Open.
- Without `publicHoistPattern: "@re-runes/*"` a shared rune file with no import of `@re-runes/core/runes` does not
  build with Vite and pnpm. Open.
- A cold Vite dev server reloads once unless the app has
  `optimizeDeps.include: ['<shared> > torioki/re-runes/<fw>']`. The plugin of re-runes could add it. Open.
- Imports in a shared package are written `./api`, not `./api.ts`: Angular's builder refuses
  `allowImportingTsExtensions`.
- jsdom's `File` and `FormData` reach the API empty, so tests put Node's in; jsdom 29, since 31 failed.
- Not run with the neutral entry: Angular's dev server, `stream` and `resource`, Next.js and Nuxt.

### The apps and their tests

- `new Submission(write)` keeps the `write` of the first render, so `ActionForm` reads its input when the form is
  sent (`react/src/components/ActionForm.tsx:6,20`).
- `Frame` and `MemberPage` are made only for their effects: an unused result of `useFactory`
  (`react/src/App.tsx:41`).
- `router.go` to the open address does not ask again after a failure.
- A task saved by somebody else starts the task form again and unsaved text is lost, as in Angular and Nuxt.
- Five assertions of the browser tests assume a server that renders (status 404 of a page, content in the first
  HTML, no API call on load, `private, no-store` on the document); `inBrowser()` in `tracker.spec.ts` and
  `cache.spec.ts` gives them the form of a single-page app. `serveApp` sends `no-cache` for the document.
- With a new `DATA_DIR` the server took 50 to 90 s to start once, and `/sign-in` answered before the database was
  ready: the tests wait for `/api/me`.

### Noticed while measuring (R7)

- Next.js: 54 of 111 API calls of the flow are `GET /api/me` of `nextjs/proxy.ts:13`, one for each request and
  prefetch. Section 4 counted 72 in all. Not a fault of the two libraries; not looked into.
- React's API cannot be counted by `count-api.mjs`: `react/server.js` calls `startTracker`, which does not keep the
  app on `globalThis`. The browser's count stands for it.
- React's sign-up and sign-out ask nothing about who is here: the answer of better-auth is written with `set()`.
