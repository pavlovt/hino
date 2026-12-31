# Notes: executing the open plan (started 2026-12-30)

## Goal

`/execute-plan plan`, everything open in `PLAN.md`: M53 steps 6b and 7, then M48, then the steps of M47 that need
neither the owner, the owner's cloud accounts nor Drizzle 1.0. The owner answered all questions up front: do not ask
again, decide by the safer default and write it down.

## Decided by the owner on 2026-12-30

They are in `PLAN.md`, under "Started on 2026-12-30" in M53. In short: one React tracker on `tracker-client` with
thin checks `tracker-vue` and `tracker-angular`; library faults are fixed and committed but **never published by this
session**; `tracker-client` imports `bind` from the neutral `torioki/re-runes`; all apps are upgraded first.

## State when the session stopped (2026-12-30, the tokens ran out)

- Baseline at c304f64: lint, typecheck and `pnpm test` pass (4,744 tests). CI of 6df761c passed.
- **Neutral entry, in progress by two Opus agents, results not seen yet.** Each was told to commit to `main` locally
  and not to tag, release, publish or push:
  - `D:\work\small\re-runes`: a specifier `<package>/re-runes` is rewritten to `<package>/re-runes/<framework>` in
    `ownImports` (`packages/core/src/vite.ts`), as 0.19.0. `main` there had an unreleased "Version 0.18.0" (724d5ff)
    of another session; npm has 0.17.1.
  - `D:\work\torioki` (cloned by this session): the entry `torioki/re-runes`, types that all three meet and functions
    that throw, as 0.31.0.
  - torioki's agent reported done: commit c0d2be5 on `main` of `D:\work\torioki`, 0.31.0, not pushed. Its report,
    not yet checked by the session: the types of the three entries are equal; a new optional peer `@re-runes/core`
    `>=0.17.0`; the rewrite was not run end to end, since re-runes 0.19 is not out; `docs/examples.md` links to the
    tag `v0.31.0`, which does not exist yet; the website was not updated; release re-runes 0.19 before or with it.
    The commit's trailer names Opus 5.6.
  - re-runes' agent reported done: commit 39cec12 on `main` of `D:\work\small\re-runes`, not pushed. No version bump:
    that repository uses changesets (`.changeset/package-entry.md`, minor), and `npx changeset version` makes it
    0.19.0 at the release. Its report, not yet checked: `follow.ts` of React had to apply the same rewrite, since
    most bundlers scan the raw source; `tracker-client` needs torioki as a dependency of its own (pnpm); an alias
    shaped like a package (`src/re-runes`) is rewritten too; Angular was tested through `transformed()` and not
    with `ng build`; Vite's dev scan may need `optimizeDeps.include` for `torioki/re-runes/<framework>`.
  - The session read both source diffs (`packages/core/src/vite.ts`, `packages/react/src/follow.ts`,
    `src/re-runes/index.ts`, `package.json`) and found no fault. Not done: the two together, end to end. Pack both
    locally and compile one shared rune file in a small Vite app of each framework before R2 relies on it.
  - **Tried together by a Sonnet agent, and it works** (its report; scratch folder `neutral-trial`, not kept): one
    unchanged `shared` package in React, Vue and Angular, each with type check, production build and a run in Edge.
    For `tracker-client` and the apps: it depends on `torioki` and `@re-runes/core` itself; with
    `publicHoistPattern: "@re-runes/*"`, as `integrations/` has, nothing else is needed; imports are written `./api`
    and not `./api.ts` (Angular's builder refuses `allowImportingTsExtensions`); a cold Vite dev server reloads once
    unless the app has `optimizeDeps.include: ['<shared> > torioki/re-runes/<fw>']`. For `AUDIT-APPS-NOTES.md`: the
    plugin of re-runes could add that itself. Not run: Angular's dev server, `stream` and `resource`, Next and Nuxt.
  - Before the release: torioki's message and docs say re-runes "0.19 or later"; re-runes must come out as 0.19.
  - Neither is pushed. Careful in re-runes: 0.18.0 is not released yet, and a release made from that folder now
    would carry this commit with its changeset still pending. The owner is told.
  - Old to-do, partly done: look at `git log -3` and `git status` in both, review each diff (the Fable review), run their checks, then
    push both so that the owner can release. If an agent did not finish, finish or redo its work.
- **Upgrade of the apps, half done and not committed.** In `integrations/`: torioki `^0.30.0` in `angular`, `nextjs`
  and `nuxt`; `@re-runes/*` `^0.17.1` in `store-react`, `store-vue`, `store-angular` and `store-client`; six lines
  added to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. `pnpm install` was started and its result not seen.
  To do: `pnpm install`, `pnpm build`, `pnpm typecheck`, `pnpm test`, then `pnpm test:e2e`, `test:e2e:cache` and
  `test:e2e:store` (set `BROWSER_CHANNEL=msedge`), fix what 0.27 to 0.30 broke, commit with the lockfile.
  torioki 0.29 and 0.30 changed behaviour: read their release notes (`gh release view v0.29.0 -R pavlovt/torioki`).

## Next steps, in order

1. Finish the two items above.
2. R1 and R2 of 6b. Until torioki 0.31.0 and re-runes 0.19.0 are on npm, the apps need a marked, temporary bridge for
   `torioki/re-runes` (an alias to the framework's entry in each app's build and tests), to be removed after the
   release. Check first whether they are out: `npm view torioki version`, `npm view @re-runes/core version`.
3. R3, R4, V1 and A1 at the same time, each in a worktree; then R5, R6, R7, R8.
4. Step 7 of M53, then M48, then M47 (check which of their steps are already done).

## Notes

- The Fable reviews are done by the session itself: the general-purpose agent is denied in auto mode. Opus and
  Sonnet steps go to the `opus` and `sonnet` agents.
- torioki's docs for re-runes: `docs/re-runes.md` in its repository. `bind(api)` gives `query`, `action`, `stream`
  and `resource`.
- **The upgrade is done and committed**: all apps on torioki 0.30.0 and `@re-runes/*` 0.17.1; build, typecheck, the
  API tests, `test:e2e:cache` (18) and `test:e2e:store` (130) pass. `test:e2e` had 33 passed and 1 failed: SvelteKit,
  `session.spec.ts:99`, "a page that is not there", no renewed cookie in the answer. Alone it passed three times, and
  SvelteKit uses neither library, so it is taken for a test that fails now and then under load. Not looked into: it
  belongs to step 7 of M47 (tests that fail now and then). Run one project with `--project=sveltekit` (with `=`).
- **Running when last saved** (results are not in the tree as commits; agents were told not to commit):
  - R1 by a Sonnet agent in `integrations/`: `tracker-client` and `integrations/react` (package `tracker-react`), with
    the bridge for `torioki/re-runes`. Every place of the bridge has the comment `BRIDGE torioki/re-runes`.
  - M48 step 1 by a Sonnet agent in the root: `docs/orms.md`, `examples/kysely`, `examples/prisma`, and whether
    `databaseErrors()` works without Drizzle. It was told not to bump the version; it reports whether one is needed.
  - To do for each: read its changes (`git status`, `git diff`), run the checks, have Opus review step 1 of M48 as
    the plan says, commit. M48 and M47 had nothing done before this run.
- **R1 is done and committed** (2c0a2c1). The bridge is in four places: `tracker-client/src/api.ts`,
  `tracker-client/tsconfig.json`, `react/tsconfig.json`, `react/vite.config.ts`. `react/vite.config.ts` also has
  `resolve.dedupe: ['@re-runes/react']`: pnpm gave the app and torioki a copy each.
- **R2 is running**, by an Opus agent (high) in `integrations/tracker-client`, not committing. After it: the session
  reviews it (the Fable review of the plan), then R3, R4, V1 and A1 start at the same time.
- **Step 1 of M48 is built and not committed** (a Sonnet agent; its report): `docs/orms.md`, `examples/kysely`,
  `examples/prisma`, and a new subpath `hinojs/postgres` with `databaseErrors()` without Drizzle, which
  `hinojs/drizzle` now wraps. Lint, typecheck, 4,757 tests, `check:guides` and `check:pack` passed for it. Prisma is
  7.10.1, since `@prisma/client@latest` is still 7 while `prisma@latest` is 8.0.1. An Opus agent is reviewing it,
  read-only. After the review and its fixes: commit without `integrations/`, then **0.65.0** (minor, a new subpath)
  in `package.json` and `packages/create-hinojs/package.json` with its line in `CHANGELOG.md`, the tag and the
  release. A release publishes to npm at once: push first and see CI green on Node 22 and 24 before the tag.
- **R2 is built** (an Opus agent; committed before the session's review). 30 unit tests in `tracker-client`, real API
  in memory; `test/mount.tsx` is the one file that names the framework. Design: `tracker` (address and session) once
  per app; each page a class that its component makes; projects, project, tasks, task are each a `query`; only
  `session.me` is a `resource`, re-runes' plain one. **The app has no bound `resource`**: the one of `bind(api)` asked
  `/api/me` again on `api.invalidate()`. R7 and R8 were to compare `query` with the bound one: decide at the review
  whether one read truly fits it, else R8 says so and shows it without code of the app.
- **A fault of re-runes 0.17.1 in React, found by R2**: a value read through `createSubscriber` is never subscribed
  to when it is in a field of a rune class (`class A { work = $state.raw(own()) }`, read in a component through
  `useFactory(() => new A())`), and torioki's `query` and `action` are made that way. Believed place: `collectHeld`
  in `packages/core/src/proxy.ts`, about line 602. Workarounds, marked `WORKAROUND`: `submission.rune.ts:28` and
  `member-page.rune.ts:44`. To do: a failing test and the fix in re-runes, committed there, then the workarounds go.
- Awkward points of R2 for `AUDIT-APPS-NOTES.md` (R7): `cache: false` needed for `/api/me` so `clear()` does not get
  the old answer back; `stop()` before a delete and `refetch()` after a refusal by hand; `create` of a project needs
  `invalidates: false`, the navigation, then a drop by hand; `action.run()` gives `undefined` for a failure and for a
  write that returns nothing; a bound `action` has no neutral type to import; a refused board tries its stream 2 or
  3 times; jsdom's `File` and `FormData` reach the API empty (tests put Node's in; jsdom 29, since 31 failed).
  `Router` has no `render` hook, which `store-angular` needed: A1 may need one.
- **R2 is committed** (7c50fc0). The session read `session`, `frame`, `member-page`, `submission` and `board` (how
  people are kept apart, the base of the pages) and found no fault; the other rune files are left to R6. Decided: no
  bound `resource` is put in for show. R8 says with the app's code why the reads are `query` and why the session is
  re-runes' plain `resource`, and shows the bound one from torioki's docs.
- **Running, four agents, none commits:**
  - Opus in `D:\work\small\re-runes`: the fault with `createSubscriber` in a class field, test first, commit there.
  - Opus in `integrations/react`: R3 and R4, all pages. May not run `pnpm install`.
  - Opus in `integrations/tracker-vue`: V1, with the lockfile of `integrations/`, the tests of `tracker-client`
    under Vue, and one browser test on port 4106. React's browser tests take 4105 (R5).
  - Sonnet in the root: the six fixes of the review of M48 step 1 (the audit of Prisma's dev dependencies, raw
    queries with `P2010`, a rollback that is proved, three sentences of the guide).
  - A1 (`integrations/tracker-angular`, port 4107) starts when V1 is done: both need the lockfile.
- **Step 1 of M48 is committed** (aa3d17c) with its review fixes, and `main` is pushed (2026-12-30). No version yet:
  see CI on Node 22 and 24 first (`gh run list --workflow CI --branch main --limit 1`), then 0.65.0 with the
  changelog line, the tag and the release. If M48 step 3 lands soon after, they can share the bump.
- **Step 2 of M48 is running**: an Opus agent (high) in a worktree of its own; only its report is kept. Step 3 is
  built from that report, by Opus (high), and reviewed by the session.
- **The re-runes fault is confirmed and fixed there**: commit 7cdbe59 on `main` of `D:\work\small\re-runes` (on top of
  39cec12), with a changeset (patch for core and react); not pushed, not released. Cause: `collectHeld` and
  `HoldingSignal` in `packages/core/src/proxy.ts` passed on only held instances, not a plain object with getters in
  a `$state.raw` field. Vue and Angular do not have the fault. Core is at 38,072 B of 39,000 B.
  - On 0.17.1 the `$effect` workaround is only partly sound: it renders only the component that made the instance
    (a `memo` child or a child that gets the instance as a prop stays old; with React Compiler a cached method call
    too), and it starts the query at mount. The agent of R3 and R4 was told: read page classes in the component that
    made them and pass plain values down. R6 checks the pages for this. After the release the two workarounds go.
  - Still not followed in React after the fix: a query in `$state` and not `$state.raw`; a class getter that calls
    `subscribe()` itself; an object of a class without runes.
- To release, for the owner, in this order: re-runes (0.18.0 is waiting; then the two changesets give 0.19.0),
  torioki 0.31.0 (its docs ask for re-runes 0.19), then the bridge and the workarounds leave `integrations/`.
- **R3 and R4 are committed** (cf23f02): all pages of `integrations/react`, checked by their agent in Edge from the
  production build. For **R5**, the assertions that assume a server that renders (the app is not wrong):
  `tracker.spec.ts:55` (status 404 of the document) and `:68-69` ("Website" in the first HTML); `cache.spec.ts:85`
  (no API request on load), `:245` (status 404) and `:258` (`private, no-store` on the document; it is `no-cache`
  from `serveApp`, and lines 261-263 about `/api` were not reached). With those out, tracker, back, accounts and
  five cache tests passed three times in a row. Also for R5: with a new `DATA_DIR` the server took 50 to 90 s to
  start that day and `/sign-in` answered before the database was ready: let `webServer` wait for `/api/me` and give
  it more than 60 s.
- **A second place of the re-runes fault** (`react/src/pages/BoardPage.tsx:14`, marked): with React Compiler a
  `$derived` of the page read in the JSX stayed one answer behind, since the compiler caches on `page`, which stays
  the same object. The re-runes agent was resumed to test exactly this against its fix 7cdbe59 and fix it if needed.
  `writes.test.ts:77` reads `columns` from the instance, so no unit test sees it: R6 adds one that reads what is
  rendered.
- Awkward points of R3 and R4 for `AUDIT-APPS-NOTES.md`: `new Submission(write)` keeps the `write` of the first
  render, so `ActionForm` reads its input when the form is sent; `Frame` and `MemberPage` are made only for their
  effects (an unused result of `useFactory`); `router.go` to the open address does not ask again after a failure;
  a task saved by somebody else starts the task form again and unsaved text is lost, as in Angular and Nuxt.
- Agents share the scratchpad and overwrote each other's `run.sh`: give each agent a folder of its own in it.

## The Opus limit was hit (2026-12-30, about 16:00): it resets on 2027-01-02, 15:00 Sofia time

Three Opus agents stopped in the middle. Their work is saved where they left it, none of it committed:

- **V1, the Vue check** (uncommitted in `integrations/`): `tracker-vue/`, `e2e/live.spec.ts`, a change of
  `e2e/playwright.config.ts`, `tracker-client/test/mount-vue.ts`, `vitest.config.ts` with a Vue project, the
  lockfile and the workspace file. Its last words: the browser test passes three times after a fix; the unit runs
  were before that fix and have to be repeated, with the checks of the whole workspace. **It changed
  `tracker-client/src/api.ts`**: `fetch` with `cache: 'no-store'`, so that Back does not get `/api/me` from the
  browser's own cache after a sign-out. That is neutral and looks right, but the session has not verified it, nor
  whether React's browser tests need it too. Not done by it: the step in `.github/workflows/ci.yml`, its report.
  To finish: `pnpm install`, `build`, `typecheck`, `test` in `integrations/`, the unit tests under Vue and React
  three times, `live.spec.ts` three times, read the diff, commit.
- **The re-runes agent** was resumed for one more case (a `$derived` of a page over a query, read in the JSX with
  React Compiler, stays one answer behind: `react/src/pages/BoardPage.tsx:14`) and stopped before it did anything
  that shows: `D:\work\small\re-runes` is clean at 7cdbe59. To do: that test against the fix, and a fix if it fails.
- **Step 2 of M48, the outbox trial**: worktree `D:\work\hino\.claude\worktrees\agent-a5584db35ca35885f`, branch
  `worktree-agent-a5584db35ca35885f`, uncommitted. Its last words: way 1 (only the write over an interface) runs with
  Kysely and Prisma; it was starting way 2 (the relay in plain SQL: `src/outbox/sql.ts`, `store.ts`,
  `connection.ts`, `kysely.ts`, `prisma.ts`, tests in `test/m48/`). No report was written. Do not delete the
  worktree before its findings are written down.

Each can be continued with a message to its agent after the reset, or its step done anew by another model.
A1, R5, R6, M48 step 3 and several steps of M47 are Opus's by the plan.

- **CI of aa3d17c failed in one job**, `test (windows-latest, 22)`: `test/outbox/on-libsql.test.ts`, "an answer
  that comes later still counts when it is good, and only then", "Never came true". The outbox was not touched by
  that commit and every other job passed, so it is taken for a test that fails now and then (M47, step 7); the job
  was started again. **0.65.0 waits** until that run is green.
- **V1 is finished by the session and committed.** With it: `integrations/` installs, builds and type-checks; the 30
  cases of `tracker-client` pass under React and under Vue (60), three times; `live.spec.ts` on `tracker-vue`
  (port 4106) passed three times. It is a project of the main Playwright config, so `pnpm test:e2e` and CI run it
  with the four trackers. Vue does not have the re-runes fault. `tracker-client/src/api.ts` now sends every request
  with `cache: 'no-store'` (Back after a sign-out). Next: A1, on the same pattern (`mount-angular`, a third project
  in `vitest.config.ts`, `live.spec.ts` on port 4107, `checks` in `e2e/playwright.config.ts`).
- **R5 is being done by the session** (Opus is out): `e2e/playwright.config.ts` has `react: 4105` (tracker, back and
  accounts specs, no session spec) and waits for `/api/me` with 120 s; `playwright.cache.config.ts` has `react: 4115`;
  `tracker.spec.ts` and `cache.spec.ts` have `inBrowser()` for the five assertions. Uncommitted until the runs pass
  three times. **A1 is running** on a Sonnet agent (not to touch `e2e` or `tracker-client/src`); after it the session
  adds `tracker-angular: 4107` to `apps` and `checks` in the Playwright config.
- **R5 is done and committed**: on React the main suite (5) and the cache suite (6, one skipped) passed three times;
  with all apps `test:e2e` had 40 passed, 3 skipped and `test:e2e:cache` 24 passed, 4 skipped. `cache.spec.ts:142`,
  "a write loads what is shown once", is the count of a write. Next: A1's result, then R6 (the review of the whole
  app: all of `tracker-client/src`, `react/src`, the tests; and a unit test that reads `columns` as rendered).
- **0.65.0 is released** (2026-12-30): commit 7427928, tag `v0.65.0`, GitHub release, which publishes `hinojs` and
  `create-hinojs`. The rerun of the failed Windows job of aa3d17c passed. To check next: `npm view hinojs version`
  shows 0.65.0, and CI of 7427928 (it is the first run with the React tracker, `tracker-vue` and the tests of
  `tracker-client` in the job of the integrations). The website does not have `docs/orms.md` yet: step 5 of M48, or
  `pnpm website D:/work/pavlovt.github.io` with a commit and a push there.
- The website has `docs/orms.md` and the two examples (site commit d5f1463, pushed), after two fixes of
  `scripts/website.mjs` (e590c4d). Not looked at in a browser. The site repository has uncommitted changes under
  `projects/torioki/` that are not this session's: left alone.
- **A1 is built** (a Sonnet agent): `integrations/tracker-angular`, `test/mount-angular.ts`, a third project in
  `vitest.config.ts`: 89 passed and 1 skipped of 90. Angular does not have the re-runes fault, and another person's
  change shows with no event (zoneless; `createSubscriber` is a signal the template reads). Its `paths` pin torioki
  and `@re-runes/angular` to one copy, since Angular's builder has no `dedupe`; only the first entry is the bridge.
- **A fault of torioki 0.30.0, found by A1** (the skipped case, `writes.test.ts:87`, "a new project leads to its
  board"): on `api.invalidate()` a query calls `load()` without `sync()` first (`dist/reactive.js:678-681`), so it
  loads its old source although the source is off by then. It shows in zoneless Angular, which renders in a later
  task: `projects.rune.ts:25-26` does `router.go` and then `api.invalidate`. Reproduction without the app:
  `page.on = false; await api.invalidate()` still fetches. To do: a failing test and the fix in `D:\work\torioki`,
  committed there; then the `testNamePattern` of the angular project in `vitest.config.ts` goes.
- For `AUDIT-APPS-NOTES.md`: re-runes has no Vite plugin for Angular, so vitest got a small one of its own.
- **A1 is committed** (d603f88): the Angular check, on port 4107 in the Playwright config; its browser test passed
  three times; `tracker-client` has 89 passed, 1 skipped of 90 under the three frameworks.
- **R6, the review, was done by the session in part** (Opus is out, and the session's tokens are short). Read: all of
  `tracker-client/src`, and of the React app `App.tsx`, `ActionForm.tsx`, the top of `BoardPage.tsx` and of
  `TaskPage.tsx`. No fault found: people are kept apart by the key, the group and the drop; no query is made in a
  component body; children get plain values. Not read: `SettingsPage`, `ProjectsPage`, `EntryPages`, `Header`,
  `Failure`, and the tests of `tracker-client`. No unit test was added for `columns` as rendered: the browser test
  "two people work on a project" is what caught it. A full review by Fable or Opus is still owed.
- **Running, four Sonnet agents, none pushes:** the fault of torioki's `invalidate` (in `D:\work\torioki`, commits
  locally); the test of a `$derived` in JSX under React Compiler against re-runes' fix (in `D:\work\small\re-runes`,
  commits locally); R7 (writes `AUDIT-APPS.md` and `AUDIT-APPS-NOTES.md`, no commit); R8 (the guide in `docs/`,
  `integrations/README.md`, `integrations/react/README.md`, no commit; it proposes the sentences for the two
  libraries' docs, which the session then adds there). After R8: `pnpm website D:/work/pavlovt.github.io`.

## torioki 0.31.0 and re-runes 0.19.0 are on npm (seen 2026-12-30, about 17:00): released by the owner or their session

- re-runes `main` is at 4e8a2ec "Version 0.19.0" and pushed: it has the neutral form and the fix for a query in a
  class field. torioki's c0d2be5 was rebased to 37bfb62, tagged `v0.31.0` and released.
- **So the bridge and the two workaround effects can go.** To do, after R7 has measured (it runs on the built
  apps): in `integrations/` set torioki `^0.31.0` and `@re-runes/*` `^0.19.0` everywhere, add them to
  `minimumReleaseAgeExclude`, remove every `BRIDGE torioki/re-runes` place (search for it: tsconfig `paths`, Vite
  aliases, `vitest.config.ts`, `tracker-angular/tsconfig.json` first entry only), remove the `WORKAROUND re-runes`
  effects in `submission.rune.ts` and `member-page.rune.ts` and their README section, then install, build,
  typecheck, the unit tests (90) and all three browser suites. Try `BoardPage.tsx` without its workaround too.
- **The fault of torioki's `invalidate` is fixed there and not released**: commit 1903250 on `main` of
  `D:\work\torioki`, one ahead of origin, with a "Fixed" line under `## Unreleased` (it would be 0.31.1). It was
  the same hole in the interval, on focus and online, the first load, and a reload after a failed load. A change
  to know: a source that differs on every run now sends no request. Until 0.31.1 the Angular case stays skipped.
- The Sonnet agent in re-runes (a `$derived` in JSX under React Compiler) is still working: uncommitted changes in
  two test files there are its own. R8's agent was told that both libraries are released.
- **R7 is done and committed**: new last sections in `AUDIT-APPS.md` and `AUDIT-APPS-NOTES.md`. Its scripts are kept
  in `.claude/audit-apps-scripts/6b/` (not in git, as the audit's own). API answers in the flow of 22 steps, for
  SvelteKit, Next.js, Nuxt, Angular, React: 58, 111, 43, 43, 40. JavaScript, gzip: 60, 226, 120, 118, 117 kB. Lines
  of code: React 586 in the app and 377 in `tracker-client/src`. React's count is the browser's plus one, the other
  four are counted on the server; one run for most. The numbers were not checked again by the session.
- **Found by R7, open: Next.js went from 72 to 111 API answers.** 54 are `GET /api/me` from
  `integrations/nextjs/proxy.ts:13`, one for each request the proxy sees, prefetches included; it came with the
  renewed session of step 4c (commits bb6c678, aa45ae2). To decide in step 7: leave prefetches out of the proxy's
  check, or keep it and say why.
- **The React Compiler case is settled** (a Sonnet agent, re-runes commit 7f23900, tests only, local, not pushed):
  on 0.19.0 a `$derived` of a page class over a query in a `$state.raw` field, read inside the JSX, is followed
  with the compiler on and off; on 0.17.1 it needed both the effect and the read outside the JSX. `useFactory`
  returns a new view per version of the instance, and the fix raises the version. So the workaround of
  `BoardPage.tsx` can go too (the upgrade agent tries it in the built app). Not checked there: torioki's real
  `query`. Still not followed, and documented in re-runes' `docs/limits.md:14`: a getter of a class that reads
  module `$state`.

## The apps are on torioki 0.31.1 and re-runes 0.19.0, with no bridge and no workaround (2026-12-30, evening)

- torioki 0.31.1 was released by the owner's other session ("Push and release"), with the fix of `invalidate`.
- In `integrations/`: versions raised, every `BRIDGE` and `WORKAROUND` gone, also the one of `BoardPage.tsx` and the
  Angular skip. `optimizeDeps.include` added in `react` and `tracker-vue` (a cold dev server reloaded once without
  it). Results: `tracker-client` 90 passed of 90 (the session ran it once more); browser suites 41 passed and 3
  skipped, cache 24 and 4, stores 130 and 4; React alone three times (the agent's runs).
- R8, the guide `docs/re-runes.md`, is committed for this state; its "Open" section is gone.
- Next: the website, the two links from the libraries' docs (local commits there), the README note of the PLAN
  (mark 6b done), then M53 step 7 (Next.js asks `/api/me` 54 times through `proxy.ts:13`), M48 steps 2-5, M47.
- Pushed: Hino `main` up to 14be4cb, and the site with the guide `docs/re-runes` (the live page gave 404 right after
  the push; check again). The link to the guide is committed locally in both libraries (torioki 00465ad, re-runes
  759b045, neither pushed; re-runes also has 7f23900, tests only).
- **R6 finished by the session**: the rest of the React app read (`SettingsPage`, `ProjectsPage`, `Header`, and
  `member-page.rune.ts` after the upgrade). No fault found. The unit tests of `tracker-client` were not read line
  by line.
- **Opus is out until 2027-01-02 15:00**, so the steps the plan gives to Opus are blocked, not given to Sonnet:
  M48 steps 2 and 3 (the outbox without Drizzle: "a mistake loses or repeats messages"), M47 steps 3 and 5. The
  Opus reviews of Sonnet's steps are done by the session instead.
- **Running, three Sonnet agents, none commits:** M53 step 7 (store flows and React counted again, the Next.js
  proxy, guides; writes `AUDIT-APPS.md`, framework guides, maybe `integrations/nextjs`); M48 steps 4 and 5
  (`docs/orms.md`, `comparison.md`, indexes); M47 steps 2 and 7 (`scripts/`, `.github/`, `test/`, `package.json`).
  After them: M47 step 1 (the stability contract, by the session), steps 4 and 6 (Sonnet), then the final report.
  Not for this run: M47 step 8 (Drizzle 1.0 is not out) and 9 (the owner).
- **M53 step 7 is committed** (see `git log`): stores unchanged since the audit; trackers now 58, 89, 45, 43, 40-42
  (SvelteKit, Next.js, Nuxt, Angular, React). The Next.js proxy skips `next-router-prefetch` requests (111 to 89);
  it rests on there being no `loading.js` and no Partial Prefetching, and `session.spec.ts` was changed to expect
  the renewal on the next page. **Open, cause not found:** since torioki 0.31.1, "clear the filter" and "open a
  task" ask once more in Nuxt (4 of 4 runs) and in React (2 of 4). Scripts: `.claude/audit-apps-scripts/7/`.
- **M48 steps 4 and 5 are committed** (85f91c4). The site is still to be generated for both.
- The scratchpad root has a stray `node_modules` (an agent's slip); harmless.
- **Committed since:** the SvelteKit loader waits for both calls (5d115f5; its session test passed 3 times);
  M47 steps 2 and 7 (b4a0df1): `pnpm check:api` with `api/*.d.ts` and `pnpm api:update`, in CI; four flaky tests
  fixed (outbox later answer, workerd upload, two memory tests). `pnpm test`: 4,771 passed. Left with a written
  cause only: storage hooks (hookTimeout), shop servers (lock_timeout), workers under load, libsql crash.
  The changelog rule of check:api is stricter than the plan (a removed or changed declaration must be NAMED in a
  line under Changed/Removed/Breaking): the owner should look at it. CLAUDE.md's list of CI checks lacks it.
- **Both libraries are pushed** by the owner's word (docs links and example rows; re-runes also tests), and the
  three websites are generated and pushed; live pages checked: torioki examples, re-runes frameworks, hino orms.
- Next: M47 steps 4 and 6 (Sonnet), step 1 (the session), the plan's status lines, then the final report.

## PAUSED by the owner (2026-12-30, late evening)

Four Sonnet agents were told to stop cleanly; their reports come as hand-backs, so check them (and `git status`)
before going on. What each was doing, and where its work lies:
- **M47 steps 4 and 6** (peer ranges; claims of the guides): uncommitted in the root (`package.json`,
  `pnpm-lock.yaml`, `CHANGELOG.md` `## Unreleased`, `docs/`). Not checked by the session. Then step 1, the
  stability page `docs/stability.md` (the session; needs step 6's list of "not tried" entries; removes
  `testDatabase` of `hinojs/drizzle`, which is a breaking change: a minor version).
- **The rest of M47 step 7 on Docker** (containers `hino-m47-*`; shop servers, storage hooks, the sqlite test, and
  the CI-only suites once): uncommitted test changes in the root, if any.
- **Why Nuxt and React ask once more since torioki 0.31.1** ("clear the filter", "open a task"): compares torioki
  0.30.0, 0.31.0, 0.31.1; a fix would be a local commit in `D:\work\torioki`, or uncommitted in `integrations/`.
- **M48 steps 2 and 3** (the outbox over Kysely and Prisma), by the owner's word on Sonnet instead of Opus, in the
  worktree `.claude/worktrees/agent-a5584db35ca35885f` on its branch, with PostgreSQL in Docker (`hino-m48-pg`):
  WIP commits on that branch only. **The session reviews every line before anything reaches `main`.**
- The owner allowed Docker for test services in general (memory `docker-for-service-tests`).
- Check that no container `hino-m47-*` or `hino-m48-*` is left: `docker ps -a --filter name=hino-m4`.
- Everything else is committed and pushed (Hino `main`, the site, torioki, re-runes). After the open steps: the
  plan's status lines (M53 6b and 7, M48, M47), a version for what is unreleased, and the final report.

### What the stopped agents reported (2026-12-30)

- **The extra request (Nuxt, React): not torioki 0.31.1.** It also happens on 0.31.0, whose core is 0.30.0's, and
  not in every run: all extras of a run come together ("clear the filter" asks the tasks again, "open a task" and
  "back to the board" ask the project again). Unproven cause, from reading: on "move a task", when the event of
  the change feed arrives before the PATCH answers, the event drops and the queries reload, then the write's own
  broader drop (`/api/projects`, torioki `src/fetch.ts:1034-1046`) removes those newer answers again and marks
  running requests as old (`:1003-1026`); the queries do not reload (`reactive.ts` about 935-943), so the next
  visit asks. May be deliberate caution of torioki. Next: log `drop`/`dropOnce` in the scratch copy
  (`scratchpad\once-more\copy`, restore `ws.orig` and `lock.orig` first), catch a run with the extras, then a
  torioki test where `invalidate(target, { writeId })` comes before the write's answer. Nothing was changed.
- **M47 step 4 is half-done and NOT verified** (uncommitted: `package.json` with an upper bound on every peer and
  a script `check:lowest`; new `scripts/check-lowest.mjs`). No install, no CI job, no changelog, no docs yet.
  Lower bounds found false: esbuild must be >=0.21.5 (the tree says 0.21.3), croner >=10.0.0, zod >=4.2.0 (4.0.0
  has no Standard JSON Schema; `docs/openapi.md:117` says "Zod 4"), `@hono/node-server` 2.1.4 fails six tests and
  the lowest that passes is not found. Brace CMS, torioki and qa-gard fit the new ranges; a raised node-server
  floor could touch Brace CMS (^2.1.11). Helper: `scratchpad\m47b\trial.sh`.
- **M47 step 6: read only.** To reword: `docs/comparison.md:42` and `:189` ("tested on AWS Lambda" was the
  emulator), `docs/storage.md:335` ("by AWS"). To run for real: outbox and storage/s3 on Bun and Deno,
  `test:workers`, perhaps the Azure Functions host in Docker.
- **M48 steps 2 and 3:** the agent hit its turn limit with no report. Its branch has "WIP: the trial as found",
  a merge of `main`, and a WIP commit of the rest made by the session. State unknown: read the diff first.
- **M48 steps 2 and 3, the agent's report (paused, NOT done, branch NOT green, nothing on `main`).** Branch
  `worktree-agent-a5584db35ca35885f`: 5dc9b19 (trial), 94a1dec (merge of main), b13660c (the build), d2e3b02 (empty,
  states the condition). Design taken: "way 2", the relay in plain SQL over one "run a statement" function; one
  store for Drizzle, Kysely, Prisma and raw `pg` (`src/outbox/{core,drizzle,client,store,statement,sql,kysely,
  prisma}.ts`); `kyselyOutbox()`, `prismaOutbox()`, `sqlOutbox()` as plugins of their own. A write through
  `in(tx)` inserts only `where pg_current_xact_id_if_assigned()` equals the id asked before, so it cannot land
  outside the transaction. `pnpm typecheck` passes. `test/postgres/outbox-clients.test.ts`: first run 76 passed and
  8 failed; after fixes 22 passed, 62 failed with 10 s timeouts and "Connection terminated unexpectedly", cause
  unknown (guess: a timeout leaves a transaction open and the next `drop table` waits). Not run: `test/outbox`,
  `test/drizzle`, lint, build, the checks. Two `db.delete` spies in `test/outbox/outbox.test.ts` (about 647 and
  1103) guard nothing now. Not started: changelog, examples, CI, `api:update`, the plan's step 2 notes (the trial's
  numbers were not re-run; `test/m48/exp.ts` is in 5dc9b19). Docs there describe code that is not proved.
  Next: PostgreSQL 17 in Docker on 55449, run the test file one group at a time (`-t "kysely, in"`), watching
  `pg_stat_activity` and `pg_locks`, to find the first hang.
- **The rest of M47 step 7 on Docker (paused, not finished).** The CI-only suites, run once locally, all passed:
  redis job 144 tests, postgres job 788 passed and 16 skipped, `test/s3` on RustFS 132. Shop, concurrent orders:
  cause shown (`lock_timeout: 5_000` in `examples/shop/database.ts:16` refuses orders queued on one product row on
  a slow machine; forced to 20 ms gives 1 of 30). **Uncommitted and NOT to be trusted yet:**
  `examples/shop/servers.test.ts` (setup orders one after another; one test accepts 503 and checks the stock).
  Open: with 4 copies in parallel the second pass failed in all 4 ("each mail once" 109-120 s, 55P03 on an `orders`
  row, then the 60 s `afterAll` timeout); not known whether the original file does the same, and it may be a real
  fault in `AbandonedOrders.cancel()` (`orders.service.ts:51`). Next: logs `scratchpad\m47c\runs\shopB*-2.log`,
  then 4 parallel loops with the original file and with the changed one, watching `pg_stat_activity`. Not
  reproduced: storage hooks (40 runs), the sqlite "reads come through" test (50 runs). Not looked at: the
  `test:workers` items. `examples/helpdesk` sets no Redis key prefix: no parallel copies on one Redis.
- All four agents have reported and all containers are removed. Uncommitted in the root, none verified:
  `examples/shop/servers.test.ts`, `package.json`, `scripts/check-lowest.mjs`.

## Resumed (2026-12-30, night)

Three agents were resumed with their context: M48 steps 2 and 3 (worktree branch), M47 steps 4 and 6 (root,
uncommitted), the extra request (scratch copy, torioki). **Held on purpose:** the rest of M47 step 7 (the shop test
under four parallel loops with a CPU hog): it disturbs the timing of the others' database tests, and may be why
the M48 tests timed out. Resume it (agent a2856328628f31032, or a new one from the notes above) when M48 is done.
- **The extra request is explained and fixed in torioki, locally: 029327e on `main` of `D:\work\torioki`, not
  pushed or released.** Cause, seen in traces: when the event of the change feed beats the answer of the PATCH, the
  event drops `/api/projects/ID` and the queries reload; the answer then drops the wider `/api/projects`
  (`CHANGING`) and those reloads were thrown away. Fix: a drop that knows what another drop of the same change
  (`writeId`) already dropped spares what has one of those tags (`src/fetch.ts`, `Store.deleteTags(tags, except)`,
  `memoryStore`). The session read the source diff: sound, since everything with those tags was stored after the
  event. It rests on the documented rule that the server sends the event only once the change can be read. It
  adds an optional argument to the public `Store` interface, and `docs/streams.md` had called the old loss
  expected: the owner decides whether to release it. Flow with the local build: no extras in 4 of 4 runs of Nuxt
  (42) and of React (39). `indexedDBStore` and Hino's stores ignore `except` and still ask once more.
- **M48 steps 2 and 3: built on the branch, head cc137e0, NOT finished, nothing on `main`** (the agent's second
  report). Alone on a quiet disk: `test/postgres/outbox-clients.test.ts` 84 of 84 (kysely, prisma, raw `pg`, each
  with `in(tx)` and `transaction()`: commit, rollbacks, write after the end refused, savepoints, two relays plus a
  Drizzle one with 600 messages, a killed process, boot errors); the CI postgres job 862 passed and 26 skipped
  once, but no green run since the tests moved to a schema; `test/outbox` 267; examples 17. The earlier hangs: a
  saturated disk (an INSERT took 11 s; drive D: at 300% disk time, writer unknown, other agents' containers were
  up), and its own create/drop database under a 10 s hook (now a schema). **Not run:** full `pnpm test`,
  `check:pack`, `check:api` (`pnpm api:update` needed), `test/outbox/imports.test.ts` (never run). **Not proved:**
  the fix for nested `transaction()` in `client.ts` and the stricter nested Prisma test. Choices to review: one
  store of SQL text for all clients, so Drizzle no longer uses its query builder (a "Changed" line); three plugins
  of their own; `pg_current_xact_id` asked per write outside `transaction()`; PostgreSQL 13+. Container
  `hino-m48-pg` (port 55449) is left up for the session. Next: when the disk is quiet, `pnpm generate`, the
  postgres job twice, `test/outbox`, then `api:update` and all checks; the plan's step 2 numbers with
  `scratchpad\m48-exp.ts` (never run); then the session's review of the whole diff against `main`.

## After the restart of the computer (2026-12-30, late)

- The computer restarted while `pnpm test` ran on the main checkout. Nothing was lost. Docker was not running after it.
  Run one heavy thing at a time: before the restart a single test file took 545 s.
- M47 steps 4 and 6 (agent `a84617efa684644c0`, finished, NOT committed, in the root): floors and ceilings of the peers in
  `package.json`, `scripts/check-lowest.mjs`, a `lowest` job in CI, `scripts/check-runtimes.mjs` with PostgreSQL and
  RustFS, `test/runtimes/services.ts`, docs. Proved floors: @hono/node-server 2.1.12, better-auth 1.7.3, bullmq 5.59.0,
  croner 10.0.0, esbuild 0.21.5, zod 4.2.0.
  - TO FIX before a commit: `docs/runtimes.md` says s3 "yes, on RustFS" on Bun, and "Last run on 2026-12-30": s3 passed
    on Deno only, and `check:runtimes` never passed whole. Rerun it alone, or put Bun back to `loads`.
  - Then: `pnpm test` alone, `pnpm check:runtimes`, `pnpm build` (llms files), `test:workers`.
  - `examples/shop/servers.test.ts` is the other agent's and stays out of that commit.
- M48 branch is unchanged at cc137e0; its container `hino-m48-pg` is gone with the restart (start a new one on 55449).

## PAUSED again (2026-12-31), asked by the owner

- The restart was a Windows crash: bugcheck 0x1A (memory management), dump `C:\WINDOWS\Minidump\123026-48843-01.dmp`.
- Drive D: is a hard disk (ST6000DM003) with the repositories AND Docker's image on it; it was saturated (queue 58,
  under 1 MB/s) with none of my work running, while another session's `mig-*` containers were up. A `pnpm test` there
  took 58 minutes and failed 3 tests on timeouts: not usable as a result.
- Way out, started and stopped at the pause: verify on a copy on the SSD,
  `C:\Users\pavlo\AppData\Local\Temp\claude\s\581672069155\scratchpad\verify\m47` (clone of main + the uncommitted M47
  diff without `examples/shop/servers.test.ts` + the two new files; `pnpm install` may be half-done: run it again).
  For PostgreSQL use a container with `--tmpfs /var/lib/postgresql/data`, so that it does not write to D:.
- Nothing of mine runs: no agent, no background task, no container.
- Next, in order: (1) in the copy: install, `pnpm test`, `check:runtimes`; fix `docs/runtimes.md` to what passed; commit
  M47 4/6 in D:\work\hino. (2) the same for the M48 branch cc137e0 (see above), review the diff, merge. (3) the shop test,
  M47 step 1, release, website, final report.

## PAUSED a third time (2026-12-31), asked by the owner

- The SSD copy `...\scratchpad\verify\m47` was being made again when the pause came: it may be incomplete. Check that
  it has `package.json` before any `pnpm` in it; otherwise delete it and clone again (a pnpm run in a folder without
  one walks up to the scratch root and tests unrelated files: that gave a false "50 failed").
- No result yet from a full `pnpm test` with the M47 changes. Everything else stands as in the section above.
- Read by the session, no fault found: `src/outbox/client.ts` and `src/outbox/store.ts` of the M48 branch (the guard of
  a write by the transaction's id, the store as SQL text). Not read yet: core.ts, drizzle.ts, relay.ts, statement.ts,
  kysely.ts, prisma.ts, sql.ts, and the tests.

## PAUSED a fourth time (2026-12-31), asked by the owner

- M47 steps 4 and 6 are DONE and committed (a23f4fb): on the SSD copy `pnpm test` 4,769 passed, 2 failed that pass alone
  (a 20 s timeout in test/drizzle/sqlite.test.ts, the known memory test); lint, typecheck, build, check:api, check:pack,
  check:guides, check:starter exit 0; `pnpm check:runtimes` "all passed" (outbox and s3 on Node, Bun, Deno).
  Not run: `check:lowest` by me (the agent: 285 s, one load failure), and the new `lowest` job on CI.
- M48: branch `m48-merged` in D:\work\hino = main (a23f4fb) + the M48 branch, conflicts resolved (changelog; peers
  `kysely <1.0.0`, `@prisma/client <8.0.0`), `api/` updated to 46 entries, a "Changed" line names `Outbox`.
  Passed on it (SSD copy, PostgreSQL in memory): lint, typecheck, build, check:api, check:pack, check:guides, and
  `vitest run test/postgres examples/kysely examples/prisma test/outbox` twice: 376 passed, 1 skipped.
  STOPPED at the pause, so still to run: full `pnpm test` with POSTGRES_URL, `test/outbox/imports.test.ts`,
  examples-cover, docs tests, lint once more. Then `git merge --ff-only m48-merged` on main.
  Read by the session without a finding: client.ts, store.ts, core.ts, statement.ts, kysely.ts, prisma.ts, sql.ts.
  Not read: relay.ts's diff, drizzle.ts, the tests. The step 2 numbers (`m48-exp.ts`) were never measured.
- After the merge: version 0.66.0 (new entries; the raised floors of the peers break below them), tag, release,
  website. Then the shop test, M47 step 1, PLAN.md lines for M47 4/6 and M48 2/3, the final report.
- Nothing of mine runs; the container hino-m48-pg is removed. The copies are in ...\scratchpad\verify\ (m47, m48).
