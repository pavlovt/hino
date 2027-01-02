# Hino

An application layer for Hono 5: controllers, dependency injection, guards, one contract per route, jobs,
queues, OpenAPI, MCP, GraphQL. The npm packages are `hinojs` (the root) and `create-hinojs`
(`packages/create-hinojs`, the starter). The repository is `pavlovt/hino`.

This file has what a new session gets wrong without it. The design and its reasons are in `PLAN.md`: read the
part named below before you change that area, and do not copy it here.

## Commands

- `pnpm lint`, `pnpm typecheck` and `pnpm test` pass before every commit. `pnpm format` fixes the style (Biome:
  single quotes, no semicolons, 110 columns).
- One folder or file: `pnpm exec vitest run test/cache`.
- CI also runs `pnpm test:toolchains`, `test:declarations`, `test:e2e`, `check:migrations`, `check:starter` and
  `check:pack`. Run the one that fits the change: `check:pack` after a new subpath or a new file that a user
  needs, `test:toolchains` after a change of the decorators.
- `pnpm check:guides` type-checks the TypeScript blocks of the README and of `docs/`. A block that shows Nest
  code or a mistake is fenced as `ts no-check`.
- The tests of Redis, S3, the mail server and the other runtimes need services that only CI starts
  (`test/redis`, `test/queue`, `test/s3`, `check:runtimes`, `test:workers`). Say so when a change touches them
  and they were not run.
- `integrations/` is a pnpm workspace of its own, with its own lockfile: the trackers and the stores, which use
  getby and re-runes. Install and run it from that folder.

## Rules that must hold

- **Work is done at boot, and the request path stays one closure per route.** The chain of a route is built at
  registration. A feature that is not configured adds no step to it and costs nothing. Nothing is resolved per
  request unless a service asks for request scope. No scanning and no reflection.
- **Routes and dependencies exist as data.** `app.routes()` is what OpenAPI, the route audit, MCP and the typed
  client read. A new feature reads the table. It does not keep a second list.
- **The core never imports a plugin.** Schedule, events, queues, OpenAPI, MCP, views and the rest attach
  through `createApp({ plugins })`, each behind its own subpath.
- **A mistake fails at boot, with a message that names it**: a missing provider, a cycle, a singleton that
  injects a request-scoped service, a view that does not exist, a route without a guard under `requireGuards`.
- **A feature is tested through `app.hono.request()`**, the real Hono path. A rule about types gets a case
  with `@ts-expect-error` in `test/types/`.
- **Every exported value is used by some example, or is listed with a reason in
  `test/examples-cover.test.ts`.** Every folder of `examples/` is linked in `examples/README.md` and
  `docs/llms.txt`; a test compares them.
- **`docs/` and `examples/` go into the npm package**: coding agents read them from `node_modules`. A guide
  that is wrong is a bug of the package.
- Before 1.0 a change that breaks an application is a minor version, with its line in `CHANGELOG.md`. Brace CMS
  and qa-gard run on Hino, and getby uses `request()` of the typed client: say which of them a breaking
  change touches.

## Decisions that look like mistakes

Each was chosen on purpose. Do not "fix" one. The reasons are in `PLAN.md`, "Context" and "Architecture".

- **Standard (TC39) decorators only.** No `experimentalDecorators`, no `emitDecoratorMetadata`, no
  `reflect-metadata`. So there are no parameter decorators: inputs are declared on the route, and services come
  from `inject()`.
- **`inject()` reads a module-level context that is set while a class is constructed**, not
  `AsyncLocalStorage`.
- **Hino builds no CORS, CSRF, security headers, compression, ETag or token checks.** Hono's middleware does
  that, through `@Use`.
- **Hino stores no users, passwords or sessions and issues no tokens.** It has the guards and one interface
  that says who the caller is. Sign-in is a library's (better-auth, brace-auth, `hono/jwt`).
- **No model client, agent framework or vector search.** The support for AI is docs that agents can read,
  streamed answers and the MCP plugin.
- **Schemas are Standard Schema types only**, so zod, valibot and arktype all work. The core imports none
  of them; `src/drizzle/zod.ts` is the one file that does.
- **Only Hono 5 is in the peer range**, and Node 22.12 or later. An application on Hono 4 stays on Hino 0.5.
- **Controllers are listed by hand.** There is no folder scan.

## Where to read

- `PLAN.md` is 4,700 lines: do not read it whole. Lines 1 to 125 are the status and which version holds which
  milestone. "Context", "Target API" and "Architecture" are the design. Find a milestone with a search for
  `**M47.`. "Open items from finished milestones", "Performance rules" and "Verification" are at the end.
- `AUDIT.md`, `AUDIT-0.41.0.md`, `AUDIT-0.58.1.md`, `AUDIT-2027-01-02.md` and `REVIEW.md`: what each audit found and what was left
  alone on purpose. Look there before you report a finding as new.
- `docs/security.md`: what Hino does and what is the application's own. `docs/comparison.md`: what Hino does
  not have.
- `docs-design-graphql*.md` in the root: the design of `hinojs/graphql`.

## Documentation and releases

- A change of `docs/` or the README also goes to the website: `pnpm website D:/work/pavlovt.github.io`, then
  commit and push that repository.
- `pnpm build` writes `docs/llms.txt` and `docs/llms-full.txt` (`scripts/llms.mjs`).
- The version is in two files that must agree: `package.json` and `packages/create-hinojs/package.json`.
- A release is the version, its section in `CHANGELOG.md`, the tag `vX.Y.Z` and a GitHub release. The release
  publishes both packages to npm at once, with no approval step (`.github/workflows/publish.yml`).
