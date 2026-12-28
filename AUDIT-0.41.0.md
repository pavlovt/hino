# Hino (`hinojs` `0.41.0`) — Comprehensive Security, Bug & Architecture Audit

> **Answered** by milestone M37 of `PLAN.md`, released as 0.42.0 to 0.45.0. What did not hold
> or was not taken over is there, with the reason. It describes 0.41.0.

- **Audited version:** `hinojs` `0.41.0` (commit `d033776`, 2026-12-26)
- **Scope:** All 92 source files in `src/`, starter package (`packages/create-hinojs/`), `scripts/`, `.github/workflows/`, `.github/dependabot.yml`, `biome.json`, `package.json`, `tsconfig*.json`, plus live checks (`pnpm typecheck`, `pnpm lint`, `pnpm test`).
- **Context vs. previous audit ([AUDIT.md](AUDIT.md) at `0.23.0`):** `0.41.0` has grown dramatically (38 → 92 files in `src/`), adding permissions, multi-authenticator `firstOf`, JWKS, `brace-auth`, WebSockets, resumable SSE `EventLog`, MCP resources/prompts, transactional outbox, webhooks, uploads, storage (disk/S3), cache, locks, rate limiting, idempotency, mail, i18n, OTel, CLI tasks, and log redaction. Most `0.23.0` audit items were addressed (though a few subtle regressions/gaps remain, noted below), and the newly added subsystems introduced several high-impact security and reliability issues.

---

## Live Repository Checks

| Check | Result | Notes |
| --- | --- | --- |
| `pnpm typecheck` | **Passed** | `tsc --noEmit` clean (note: root `vitest.config.ts` is excluded from [tsconfig.json](tsconfig.json)). |
| `pnpm test` | **Passed** | `122` files passed, `10` skipped (external services), **`1972` tests passed, `0` failed** in `245.77s`. |
| `pnpm lint` | **Failed (exit 1)** | Biome discovers nested root configs inside local `.claude/worktrees/*/biome.json` because `.claude` is not excluded in [biome.json](biome.json) (and `scripts/**` is excluded from linting). |

---

## Executive Summary

Hino's overall engineering quality is exceptionally high: zero-magic TC39 decorators, compile-at-boot single-closure routes, strong defense-in-depth instincts (`checkKey`, `timingSafeEqual`, `rawBody` checks, `O_NOFOLLOW`, `forLog`, `requireGuards`, inherited guard safety), and nearly 2,000 passing tests.

However, this line-by-line audit uncovered **2 Critical**, **23 High**, **29 Medium**, and **18 Low** concrete bugs and security issues, plus **7 strategic missing features / architectural improvements**:

| Severity | Count | Key Risk Areas |
| --- | ---: | --- |
| **Critical** | 2 | MCP allowlist escape to unexposed routes; Drizzle `updateMany`/`deleteMany` full-table wipe via `isNull: false` / `EmptyFilter` |
| **High** | 23 | Auth/permissions/CSRF (`caller` spoofing, stale WS/SSE permissions, `@Public()`+`@Roles()`, `better-auth` CSRF & sign-out cookie overwrite, `brace-auth` API key CSRF conflict), body-limit bypasses, SSE `HEAD` permanent leak, WS upgrade crashes / origin bypass / backpressure bug, `i18n` `Vary: Origin` CORS cache poisoning, `idempotency` memory OOM, `rate-limit` refusal bypass, `cache` Redis claim deletion, `lock` extension math, `mail` MIME injection, `upload` epilogue/race leaks, `s3` infinite recursion, `forLog` redaction bypass, `openapi` `?version=` / unpinned Swagger CDN, `otel` inbound baggage, `outbox` poison-pill & shutdown race, `events` listener leak / Redis hang / spoof & loop, `drizzle` closed-tx reuse & cursor 500s, `queue` ID check bypass, `schedule` cross-instance overlap, `tasks` world-readable REPL history |
| **Medium** | 29 | JWKS stale-extension & validation gaps, `guardUnknownPaths` specificity oracle, `Response` `@Header()` drop & `null` response schema skip, `FORM`/`JSON_TYPE` `\b` regex, `brace-auth` stale headers, `HTTPException` 5xx detail leak, `/health` DoS amplification, `EventLog` multi-tenant oracle, `SseId` CRLF injection, `isWebSocket` non-GET method confusion, `s3` HTTP 200 `<Error>` / BiDi RLO / missing timeouts, `upload` negative limits & locked-stream deadlock, `mail` partial retry duplicates & size bypass, `logger` secret-key & URL gaps, `braceml` boot traversal, DI alias cycles, `openapi` recursive schema crash, `vite` `.tsx` JSX break, CI digest pinning |
| **Low / Tooling** | 18 | Prototype lookups, `check-guides.mjs` missing exports, `biome.json`, `create-hinojs` edge cases, minor lifecycle/resource bugs |

---

## Section 1: Critical Findings

### C1 — [Critical / Security — Allowlist Escape] `hinojs/mcp`: `@Tool()` / `@Resource()` / `@Prompt()` Can Dispatch to Unexposed Static, Mounted, Regex, and Versioned Routes
- **Location:** [src/mcp/operation.ts](src/mcp/operation.ts#L220-L262), [src/mcp/resources.ts](src/mcp/resources.ts#L264-L285)
- **Mechanics:** `operationOf().send()` substitutes path parameters into `route.path` and dispatches a synthetic `Request` through the full `app.fetch(request, call.env)` router without pinning or verifying that the executed route is the intended `route`.
  1. **Static sibling hijack:** If `@Get('/users/:id')` has `@Tool()` or `@Resource()`, and `@Get('/users/export')` (or `DELETE /users/purge` beside `DELETE /users/:id`) is intentionally **not** exposed to MCP, passing `{ id: "export" }` routes to the static route because Hono matches static segments before `:param`.
  2. **Mounted router hijack:** `mount` routers register before controller routes ([src/app.ts](src/app.ts#L953-L972)), so passing `{ id: "internal" }` hijacks a mounted router at `/users/internal`.
  3. **Regex / optional segment escape:** For `/users/:id{[0-9]+}`, passing `{ id: "admin" }` fails the regex and falls through to an unexposed `/users/admin` route.
  4. **Version header override:** `...call.headers` is spread **after** `...versionHeaders` ([src/mcp/operation.ts](src/mcp/operation.ts#L242-L244)), allowing a forwarded `accept` or `x-api-version` header to hit a different API version.
- **Fix:** Pin the expected `RouteInfo` to the synthetic `Request` (e.g. via a `WeakMap<Request, RouteInfo>` checked in the dispatch pipeline) so any dispatch resolving to a different route or mounted router aborts with `400`/`404` before any handler runs. Spread `...versionHeaders` *after* normalized lowercase `call.headers`.

### C2 — [Critical / Data Loss] `hinojs/drizzle`: `deleteMany()` / `updateMany()` Still Wipe Every Row on `isNull: false`, `isNotNull: false`, and `EmptyFilter`
- **Location:** [src/drizzle/index.ts](src/drizzle/index.ts#L359-L377), [src/drizzle/index.ts](src/drizzle/index.ts#L820-L866)
- **Mechanics:** `#matching()` rejects `{}`, `undefined` (`hasUndefined`), and nested empty objects (`hasEmptyObject`), closing the `0.23.0` finding. However, Drizzle 1.0's `relationsFilterToSQL` / `relationsFieldFilterToSQL` **also** silently omits:
  - `{ col: { isNull: false } }` and `{ col: { isNotNull: false } }` (`if (!value) continue`)
  - `Symbol.for('drizzle:EmptyFilter')` (e.g. `{ status: EmptyFilter }` or `{ RAW: () => EmptyFilter }`)
  - `{ NOT: { col: { isNull: false } } }` or relation subfilters containing them
  A very common developer mistake — `repo.deleteMany({ deletedAt: { isNull: false } })` expecting `IS NOT NULL` — passes `#matching()`, produces a subquery with **no `WHERE` clause**, and deletes or updates **every row in the table**.
- **Fix:** Recursively reject `Symbol.for('drizzle:EmptyFilter')` and falsy `isNull`/`isNotNull` values in `#matching()`. As defense-in-depth, verify that `found.getSQL()` actually contains a compiled `WHERE` predicate before running the write.

---

## Section 2: High-Severity Security & Reliability Findings

### Auth, Permissions, Guards & HTTP Core

#### H1 — [Security — Caller Spoofing] Unnamespaced `'caller'` Context Key Enables Spoofing via `Auth.find()` on `@Public()` Routes
- **Location:** [src/auth/index.ts](src/auth/index.ts#L29), [src/auth/index.ts](src/auth/index.ts#L106-L109), [src/auth/index.ts](src/auth/index.ts#L125-L129)
- **Mechanics:** `CALLER` is the generic Hono variable `'caller'`. When authentication returns `null`, `#ask()` does not clear `CALLER`, and `Auth.find(c, key)` ignores the `null` result of `await this.caller(c)` and returns `key.find(c)` (`c.get('caller')`). If any user or third-party middleware sets `c.set('caller', ...)`, unauthenticated requests to `@Public()` routes calling `auth.find(c, CurrentUser)` read the untrusted middleware value as an authenticated caller.
- **Fix:** Namespace `CALLER` as `'hino.auth.caller'` (or use a module-private `WeakMap<Context, unknown>`) and have `Auth.find()` return `caller === null ? undefined : (caller as T)` directly.

#### H2 — [Security — Authz Bypass] Stale Cached `caller` on Long-Lived WebSockets / `@Sse()` Defeats Permission Re-Evaluation
- **Location:** [src/auth/permissions.ts](src/auth/permissions.ts#L140-L160), [src/auth/index.ts](src/auth/index.ts#L96-L103)
- **Mechanics:** `Checks.of(c)` intentionally bypasses its `HELD` cache when `isUpgraded(c) || isHeld(c)` so permissions are re-checked on long-lived sockets/streams. However, `#read(c)` calls `this.#auth.caller(c)`, which **permanently caches** the handshake-time `caller` in `c.get('hino.auth.read')`. Role revocations, bans, session revocations, and expired JWTs are never observed on subsequent `access.of(c)` checks.
- **Fix:** Bypass `READ` caching when `isUpgraded(c) || isHeld(c)` (e.g. an internal fresh-read path in `Auth` that re-invokes `authenticate(c)` and clears `CALLER` on `null`).

#### H3 — [Security — Guard Bypass] `@Public()` Silently Disables `@Roles()` at the Same Level and Leaks Into Overridden Subclass Routes
- **Location:** [src/http/router.ts](src/http/router.ts#L422-L466), [src/http/router.ts](src/http/router.ts#L536-L542), [src/auth/index.ts](src/auth/index.ts#L223-L225)
- **Mechanics:**
  1. Putting `@Public()` and `@Roles('admin')` on the same route or controller boots without error because `assertNotTakenOff()` only checks `guards`, while `assertRolesRead()` and `checkRoles()` skip `route.public === true` — leaving the route completely public.
  2. In `memberCustomOf()` ([src/http/router.ts](src/http/router.ts#L458-L466)), `last` only looks for `CUSTOM` or `GUARDS`, not `ROUTES`. If a base method has `@Public() @Get('ping') status()` and a subclass overrides it with a brand new route `@Get('internal') override status()` (relying on global `guards: [SignedIn]`, with no class-level `@UseGuards`/`@Roles`), the subclass route silently inherits `@Public()` and bypasses global guards.
- **Fix:** Fail boot when `@Public()` drops `@Roles()` at the same level; include `level.has(ROUTES)` in `memberCustomOf()`'s `last` check so re-declared subclass routes must explicitly repeat `@Public()`.

#### H4 — [Security — CSRF] `betterAuthPlugin` Lacks Cross-Site Protection on Controller Routes (Compounded by Implicit Form Parsing)
- **Location:** [src/better-auth/index.ts](src/better-auth/index.ts#L135-L198), [src/http/schema.ts](src/http/schema.ts#L240-L264)
- **Mechanics:** `betterAuthPlugin` authenticates controller routes via `instance.api.getSession({ headers })` (reading browser session cookies) without registering cross-site (`Sec-Fetch-Site` / `Origin`) protection like `braceAuthPlugin`'s `OwnPagesOnly`. Worse, `bodyOf()` in `src/http/schema.ts` automatically parses `application/x-www-form-urlencoded` and `multipart/form-data` on **every** route with a `body` schema, making JSON APIs accept CORS-simple cross-site `<form method="POST">` submissions.
- **Fix:** Add default-on cross-site middleware to `betterAuthPlugin` (honoring `trustedOrigins` and `crossSiteSafe` authenticators, mirroring `braceAuthPlugin`), and consider making form parsing opt-in or configurable on JSON routes.

#### H5 — [Security — Auth / Session Bug] `betterAuthPlugin` `sendRenewed` Can Overwrite Sign-Out Cookies (and Throws on `101`)
- **Location:** [src/better-auth/index.ts](src/better-auth/index.ts#L88-L101), [src/better-auth/index.ts](src/better-auth/index.ts#L157-L161)
- **Mechanics:** `sendRenewed` deduplicates `Set-Cookie` headers by **exact full string** instead of cookie name. If a guarded handler calls `auth.api.signOut()` or clears the session cookie (`Set-Cookie: session=; Max-Age=0`), `!sent.has(renewedCookie)` is `true` and `sendRenewed` appends the renewed active session cookie *after* the clearing cookie, undoing logout in the browser. Also `new Response(c.res.body, c.res)` throws `RangeError` if `c.res.status === 101`.
- **Fix:** Skip `101` responses and deduplicate by cookie name (`cookie.slice(0, cookie.indexOf('='))`) so renewed cookies never overwrite an explicit clear/replacement from the handler.

#### H6 — [Bug / Security — Broken Feature] `braceAuthPlugin` `apiKeys` Always Fails Cross-Site Requests (`403 cross_site`)
- **Location:** [src/brace-auth/index.ts](src/brace-auth/index.ts#L204-L208), [src/brace-auth/index.ts](src/brace-auth/index.ts#L258-L274)
- **Mechanics:** `accounts` does not implement `crossSiteSafe(c)` for `keyHeader` (`x-api-key`), and API key auth sets `c.set(OWN, found.user)` — the same marker `OwnPagesOnly` checks (`c.get(OWN) !== null`) to detect cookie sessions. Every cross-origin API-key request is rejected with `403 cross_site`. Also `apiKeys: { header: '' }` is not validated at boot.
- **Fix:** Track cookie-based sessions with a separate flag from `OWN` (for `TwoFactorReady`), implement `crossSiteSafe: (c) => keyHeader !== undefined && c.req.header(keyHeader) !== undefined`, and validate `keyHeader` at boot.

#### H7 — [Security — DoS / Body Limit Bypass] `limitBody()` Early Return on `Content-Length` & Ignored `bodyCache`; `braceAuth` & `betterAuth` Use `hono/body-limit`
- **Location:** [src/http/body-limit.ts](src/http/body-limit.ts#L57-L65), [src/brace-auth/index.ts](src/brace-auth/index.ts#L248-L303), [src/better-auth/index.ts](src/better-auth/index.ts#L141-L192)
- **Mechanics:**
  1. `limitBody()` returns early without wrapping `raw.body` in `count()` whenever `Content-Length <= max` (bypassed by decompressed bodies / zip bombs or transports that do not truncate at `Content-Length`), and silently skips limiting when middleware pre-read the body into Hono's `c.req.bodyCache` (`raw.bodyUsed === true`, `KEPT.get(c) === undefined`).
  2. `braceAuthPlugin` and `betterAuthPlugin` use `hono/body-limit` instead of `limitBody()` and never call `checkBodyLimit()`: `bodyLimit: NaN` (e.g. unset env var) or malformed/negative `Content-Length` disables protection, and `hono/body-limit` replaces `c.req.raw` without calling `keepAddress(c, request)` (breaking `clientAddress(c)` on Bun / internal requests).
- **Fix:** Always wrap `raw.body` in `count()` (keeping the `> max` fast reject), enforce `max` against `c.req.bodyCache` when `raw.bodyUsed`, validate `options.bodyLimit` with `checkBodyLimit()`, and switch both auth plugins to Hino's `limitBody()`.

---

### Streaming (SSE), WebSockets & MCP

#### H8 — [Security — Memory/Timer DoS] `HEAD` Requests to `@Sse()` Routes Permanently Leak Streams, Generators, `RequestScope`, and `EventLog` Timers
- **Location:** [src/http/sse.ts](src/http/sse.ts#L177-L270)
- **Mechanics:** Hono automatically dispatches `HEAD` to `GET` handlers and then discards `response.body` without reading or cancelling it. `compileSse()` never checks `c.req.method === 'HEAD'`: it adds the stream to `Streams.#open`, calls `holdRequest(c)`, and blocks forever on the backpressured `TransformStream`. Every `HEAD /events` returns `200 OK` immediately while permanently leaking memory, a generator, held request resources, and (for `EventLog`) an un-`unref()`'d 15s `setInterval`. Furthermore, `if (opening) await send(stream, opening)` (line 244) and `await encode(step.value)` (line 248) are not wrapped in `orStopped(...)`, which can stall graceful shutdown.
- **Fix:** If `c.req.method === 'HEAD'`, release the iterator after validating `opening`, set SSE headers, and return `c.body(null, 200)` without calling `streams.add`, `holdRequest`, or `streamSSE`. Wrap `send(stream, opening)` and `encode()` in `orStopped(...)`.

#### H9 — [Bug — Process Crash] Unhandled Promise Rejection in WebSocket `Hub.#arrive()` `Promise.race`
- **Location:** [src/ws/hub.ts](src/ws/hub.ts#L183-L199), [src/ws/hub.ts](src/ws/hub.ts#L264-L270), [src/ws/connection.ts](src/ws/connection.ts#L212-L218)
- **Mechanics:** `await Promise.race([next(), refused])` attaches no `.catch()` handler to `next()`. If `refused` wins (30s open timeout or shutdown `streamGrace` timeout) and `next()` subsequently rejects (e.g. `#open()` throws `ServiceUnavailableException` when `this.#ending || conn.ended`), Node emits `unhandledRejection` and crashes the server. Also note `Hub.#readBearer()` ([src/ws/hub.ts](src/ws/hub.ts#L233)) replaces `c.req.raw = new Request(...)` without `keepAddress()`, losing `clientAddress` on Bun/internal requests.
- **Fix:** Attach `downstream.catch(() => {})` (or log unexpected errors) before racing, track `downstream` for shutdown drain, and call `keepAddress(c, request)` in `#readBearer()`.

#### H10 — [Security — CSWSH] WebSocket Default `isSameHost()` Accepts Non-HTTP Schemes and Ignores `X-Forwarded-Proto` Behind TLS Proxies
- **Location:** [src/ws/hub.ts](src/ws/hub.ts#L206-L225), [src/ws/hub.ts](src/ws/hub.ts#L588-L598)
- **Mechanics:** `isSameHost` never checks `protocol === 'http:' || protocol === 'https:'`, so custom/non-HTTP origins (`ws://host`, `ftp://host`, `custom://host`) match `new URL(protocol + '//' + own).host === host` even on `https://` servers. Behind a TLS-terminating proxy (`trustProxy`), `c.req.url` is `http://`, allowing `Origin: http://app.example.com` to open an authenticated `wss://app.example.com` socket. Comparing `Origin` against `Host` also allows DNS rebinding when `origins` is omitted.
- **Fix:** Require `protocol === 'http:' || protocol === 'https:'`, honor `X-Forwarded-Proto` when `trustProxy` is enabled, and warn/document configuring explicit `origins` in production.

#### H11 — [Security — Origin Bypass & Guard Gap] `mcp({ allowedOrigins: [] })` Silently Disables Origin Protection + Bypasses `guards` / `requireGuards`
- **Location:** [src/mcp/index.ts](src/mcp/index.ts#L183-L225), [src/mcp/index.ts](src/mcp/index.ts#L267-L276)
- **Mechanics:** `@modelcontextprotocol/sdk`'s `validateRequestHeaders()` skips validation when `allowedOrigins.length === 0` or `allowedHosts.length === 0`. Passing `allowedOrigins: []` (matching `sockets({ origins: [] })` to block all browsers) silently **allows every origin**. When omitted, DNS rebinding protection is off completely. Additionally: `options.middleware` runs *before* `bodyLimit`, `maxBody` is not forwarded as `maxRequestBodySize` (silently capped at the SDK's 4 MB default when raised/disabled), and `/mcp` discovery methods (`tools/list`, `resources/list`, `prompts/list`) bypass `createApp({ guards, requireGuards })`.
- **Fix:** Enforce `Origin`/`Host` checks directly in Hino middleware (treating `[]` as deny-all), place `bodyLimit` before `options.middleware`, forward `maxRequestBodySize`, and document/integrate `requireGuards` policy.

#### H12 — [Bug — Backpressure Corruption] Re-Entrancy Bug in `Conn.#work()` Breaks Per-Message Backpressure
- **Location:** [src/ws/connection.ts](src/ws/connection.ts#L276-L294)
- **Mechanics:** `this.#paused = false` executes *after* `this.#wire!.resume()`. If `resume()` synchronously delivers a held message (as `src/testing/connect.ts` does), the re-entrant `#work()` calls `#pause()`, sees `this.#paused === true`, skips `wire.pause()`, and then the outer `#work()` overwrites `this.#paused = false` — leaving the wire permanently unpaused while async handlers run.
- **Fix:** Set `this.#paused = false` *before* calling `this.#wire!.resume()`.

#### H13 — [Bug — Client Crash] `ClientSocket` Throws Uncaught Exceptions on Binary/Malformed/`"null"` Frames & Hangs on Throwing Error Listeners
- **Location:** [src/client/socket.ts](src/client/socket.ts#L109-L114), [src/client/socket.ts](src/client/socket.ts#L144-L150)
- **Mechanics:** `current.onmessage` calls `JSON.parse(data)` with no `typeof data === 'string'` guard, no `try/catch`, and no non-null object check on `message`, crashing Node.js clients on binary/malformed/`"null"` frames. In `giveUp()`, `tell('error', ...)` runs before `ended(4400, detail)`, so a throwing error listener leaves `socket.state` permanently stuck in `'connecting'`.
- **Fix:** Guard `typeof data === 'string'`, wrap `JSON.parse` in `try/catch`, validate `message` shape, and run `ended()` in `finally` (or before `tell('error', ...)`).

---

### Rate Limit, Cache, Lock, Idempotency & i18n

#### H14 — [Security — CORS/CDN Cache Poisoning] `i18n` `mark()` Prematurely Instantiates `c.res`, Destroying Handler `Vary: Origin` and Leaking `Content-Language` onto Errors
- **Location:** [src/i18n/index.ts](src/i18n/index.ts#L183-L191), [src/i18n/index.ts](src/i18n/index.ts#L212-L218)
- **Mechanics:** Calling `messages.current()` triggers `mark()`, which reads `c.res.headers`. In Hono 5, reading `c.res` eagerly instantiates `this.#res = new Response(null, ...)`. When the handler later returns `new Response(body, { headers: { Vary: 'Origin', ... } })`, Hono's `set res` merges `this.#res`'s headers onto the new response via `.set()`, **overwriting `Vary: Origin` with `Vary: Accept-Language`** (enabling cross-origin CDN/proxy cache poisoning) and clobbering explicit `Content-Language`. If the handler throws an error rendered in English, the prematurely set `Content-Language` leaks onto the error response.
- **Fix:** Do not touch `c.res` before `c.finalized`; apply `Vary` (merging, never overwriting, and respecting `Vary: *`) and `Content-Language` after `await next()` (coordinating with `@Idempotent()` cleanly).

#### H15 — [Security — Memory OOM DoS] `idempotency` `memoryStore.keep()` Completely Bypasses `maxSize`
- **Location:** [src/idempotency/store.ts](src/idempotency/store.ts#L74-L108)
- **Mechanics:** `claim()` checks `used >= maxSize` when `entry.response` is `undefined` (only `500` bytes). `keep()` then writes the full serialized response (up to ~1.33 MiB base64) via `put()` **with zero `maxSize` check**. Concurrent requests easily exceed `maxSize` by 10–100× and OOM the process. Additionally, `claim()` only sweeps expired entries every 10s (`SWEEP_EVERY`), so it rejects with `503` when `used >= maxSize` even if expired entries could free space.
- **Fix:** Force an expiration sweep in `claim()` when `used >= maxSize`, and enforce `maxSize` in `keep()` (falling back to `{ status, headers: {}, body: null }` rather than exceeding `maxSize`, so duplicate execution stays prevented without unbounded RAM growth).

#### H16 — [Security — Brute-Force Bypass] `rate-limit` `#watchGuards` Uses Process-Local `#refused` Map, Allowing Multi-Instance & Concurrent Burst Bypasses
- **Location:** [src/rate-limit/limiter.ts](src/rate-limit/limiter.ts#L242-L270)
- **Mechanics:** For function-keyed limits, `#watchGuards` checks only the local `this.#refused` map before `await next()` and only updates the shared Redis store *after* `next()` returns a refusal. Across $N$ instances behind a load balancer, an IP blocked on Instance 1 still hits guards on Instances 2…$N$ (and succeeds if it guesses a valid token); even on 1 instance, 100 concurrent requests all pass line 254 simultaneously before any refusal is recorded.
- **Fix:** Add a shared `peek`/`count` (or short-TTL Redis block key) checked before `next()` for shared stores, and document/bound concurrent pre-guard attempts.

#### H17 — [Bug — Cache Stampede] `cache` `redisStore.claim` `fill(undefined)` Unconditionally `DEL`s Active Claims of Concurrent / Post-Invalidation Loaders
- **Location:** [src/cache/store.ts](src/cache/store.ts#L198-L206)
- **Mechanics:** Concurrent cold-cache loaders across instances share `c:<key>`'s token. If Loader A's `load()` fails (or returns `undefined`), `fill(undefined)` runs `DEL c:<key>` unconditionally (without even checking the token), invalidating Loader B's write (and destroying a fresh post-`delete()` claim on another instance).
- **Fix:** Make `fill(undefined)` a no-op in `redisStore.claim` — leaving `c:<key>` to expire via `CLAIM_HOLDS` TTL is completely safe because `set()`/`delete()` already remove it.

#### H18 — [Bug — Premature Lock Loss & Redis Pileup] `Locks.#hold` Extension Retry Math Leaves Zero Retry Budget (`<= 3s`) & `answerOf()` Has No Circuit Breaker
- **Location:** [src/lock/index.ts](src/lock/index.ts#L183-L201), [src/store-call.ts](src/store-call.ts#L5-L20)
- **Mechanics:**
  1. `extend` runs at `lifetime / 3`, times out after `min(1000, lifetime / 3)`, and schedules the next retry another `lifetime / 3` later. For any `lifetime <= 3000ms`, a single timeout reaches `2/3` and schedules retry at `3/3` (exact expiry — **zero retries**). Even on the 30s default, the final 8 seconds sit idle without retrying.
  2. `answerOf()` has no circuit breaker (unlike `Limiter`), so a hung Redis causes every `Locks` and `Idempotency` call to stall 1s and spawn a detached `#release` stalling another 1s.
- **Fix:** Retry failed `extend` attempts with a short backoff (e.g. `min(250, lifetime / 10)`) and tighten timeout to remaining headroom; add a shared circuit breaker to `answerOf()` (and fast-path synchronous `memoryStore` returns to avoid per-call timer allocations).

---

### Storage, Uploads, Mail & Logging

#### H19 — [Security — MIME Injection] `Mailer.#load()` Passes Unvalidated `stored.contentType` to `nodemailer`
- **Location:** [src/mail/index.ts](src/mail/index.ts#L273), [src/mail/smtp.ts](src/mail/smtp.ts#L102-L106)
- **Mechanics:** Explicit `attachment.contentType` is restricted by `CONTENT_TYPE = /^[\w.+-]+\/[\w.+-]+$/`, but storage-backed attachments inherit `stored.contentType`, which allows `;`, quotes, and parameters (`storage.ts:isContentType`). `nodemailer`'s `MimeNode` parses `;` parameters (allowing `name="spoofed.exe"` or `multipart/mixed; boundary=...`), and `MailComposer` automatically inlines `message/rfc822` unencoded (`7bit`/`8bit` instead of `base64`).
- **Fix:** Validate `stored.contentType` against `CONTENT_TYPE` (rejecting `multipart/*` and `message/*`, falling back to `application/octet-stream`), and explicitly set `contentDisposition: 'attachment'` and `contentTransferEncoding: 'base64'` in `smtp.ts`.

#### H20 — [Security — DoS & Stream Race] `uploadParts()` Leaks Background `pump()` on Epilogue & Races `reader.read()` / `parser.write()` on Early Exit
- **Location:** [src/upload/index.ts](src/upload/index.ts#L135-L215)
- **Mechanics:**
  1. When `--boundary--` completes cleanly (`ended = true`), `finally` calls `fail()`, which no-ops (`if (ended || failure) return`), leaving `pump()` running in the background after `200 OK` reading an unbounded RFC 2046 epilogue indefinitely.
  2. On early exit (`break`/`throw`), `fail()` calls `void discard(reader)` concurrently with `pump()`'s pending `await reader.read()`, and `pump()` does not re-check `if (failure)` before feeding the chunk to `parser.write()` (which can also hang forever if `file.destroy()` fires while busboy is paused).
- **Fix:** Give `pump()` sole ownership of `reader`, check `if (failure || stopped)` immediately after `reader.read()`, cancel pending `parser.write` promises in `fail()`, and run `discard(reader)` once `pump()` exits (including on clean `ended` exit to bound epilogues).

#### H21 — [Bug — Infinite Recursion / Amplification] `s3Storage.get()` Recurses Unboundedly When `HEAD` Fails and `GET` Returns `200`
- **Location:** [src/storage/s3.ts](src/storage/s3.ts#L304-L317)
- **Mechanics:** If `HEAD` fails (e.g. proxy/IAM denies `HEAD` with `403`/`405` while permitting `GET`, or rapid key churn) and the fallback `GET` returns `200 OK`, line 314 cancels the body and calls `return await adapter.get(key)` with no recursion bound — looping indefinitely.
- **Fix:** Either construct `StoredFile` directly from the `200 OK` `GET` response or cap retries at 1 (`retried = false`).

#### H22 — [Security — Log Redaction Bypass] `forLog()` & `ConsoleLogger` Bypass Redaction on Nested Arrays, Plain Objects, Prototype Getters, and MySQL `sqlMessage` Without `sql`
- **Location:** [src/error-for-log.ts](src/error-for-log.ts#L108-L176), [src/logger.ts](src/logger.ts#L153-L180)
- **Mechanics:**
  1. `held()` only inspects `Reflect.ownKeys` and 1-level arrays, missing plain-object properties (`err.meta = { dbError }`), 2D arrays (`[[pgError]]`), and prototype `get cause()` / `get errors()` getters. Meanwhile `ConsoleLogger`'s `inside()` passes `inError = true` into nested arrays/causes and **skips `forLog(value)`** whenever `inError` is `true` — leaking raw `pgError.detail`, `params`, `sql`, and `command.args` to logs!
  2. `hasData()` misses MySQL errors that have `sqlMessage` with embedded values when `sql` is `undefined` and `error.message` differs from `sqlMessage`, returning the error untouched.
- **Fix:** Traverse `error.cause`, `error.errors`, nested plain objects, and nested arrays (with cycle/depth tracking) in `forLog()`; check `isMysql(error)` `sqlMessage` scrubbing in `hasData()`; and remove the `inError` short-circuit in `ConsoleLogger` (track already-cleaned errors with a `WeakSet<Error>` instead).

---

### OpenAPI, OTel, Drizzle, Outbox, Queue, Schedule, Events & Tasks

#### H23 — [Security — Exposure & Supply Chain] `openapi()` `?version=` Overrides Pinned `apiVersion`, Bypasses Guards, and Swagger UI Loads Unpinned CDN JS Without SRI/CSP
- **Location:** [src/openapi/index.ts](src/openapi/index.ts#L605-L644)
- **Mechanics:**
  1. `GET /v1/openapi.json?version=2` overrides a pinned `openapi({ apiVersion: '1' })`, exposing unreleased/internal API versions.
  2. `openapi()` mounts `/openapi.json` and `/docs` directly on `app.hono`, bypassing `createApp({ guards, requireGuards: true })`.
  3. `swaggerUI({ url: documentPath })` loads floating unpinned `https://cdn.jsdelivr.net/npm/swagger-ui-dist/swagger-ui-bundle.js` with no version pin, SRI, CSP, or self-hosting option exposed in `OpenApiPluginOptions`.
- **Fix:** Ignore `?version=` when `options.apiVersion` is pinned; pin `swagger-ui-dist` version and expose `version`/`baseUrl`/self-host + CSP headers; integrate with `guards`/`requireGuards`.

#### H24 — [Security — Context Injection & DoS] `otel()` Propagates Untrusted Inbound `baggage` to Downstream Services & Allows Client-Forced 100% Sampling
- **Location:** [src/otel/index.ts](src/otel/index.ts#L186-L197), [src/otel/index.ts](src/otel/index.ts#L281-L285)
- **Mechanics:** While `aroundWork()` carefully calls `propagation.deleteBaggage(inside)` (*"Baggage may have come from a client"*), `begin()` keeps client-supplied `baggage` headers active for the entire request, forwarding attacker-controlled baggage to downstream internal HTTP/RPC services. External clients can also send `traceparent: 00-...-01` to force 100% sampling and inject arbitrary `trace_id` values into logs, with no opt-out option in `OtelOptions`.
- **Fix:** Strip inbound baggage in `begin()` (`propagation.deleteBaggage(parent)`) by default, and add an opt-in/trust predicate for external `traceparent` / `baggage`.

#### H25 — [Bug — Stale Connection / Data Integrity & 500s] `hinojs/drizzle`: Closed Transaction Scope Still Exposed + Cursor Validation Gaps
- **Location:** [src/drizzle/index.ts](src/drizzle/index.ts#L232), [L294-L335](src/drizzle/index.ts#L294-L335), [L487-L531](src/drizzle/index.ts#L487-L531), [L954-L965](src/drizzle/index.ts#L954-L965)
- **Mechanics:**
  1. `db`, `inTransaction`, `transaction()`, and `afterCommit()` read `storage.getStore()` without checking `scope.open`. Background/unawaited async work inheriting the `AsyncLocalStorage` scope after commit reuses a released `PoolClient` (risking cross-request interference) or pushes callbacks into a dead `hooks` array that never runs.
  2. `fitsColumn()` fails to bound `bigint int64`, `string int64`, `number int16`, `string enum`, `inet`/`cidr`/`macaddr`/`interval`, calendar-invalid dates/timestamps (`"2024-99-99"`), and `null` cursor entries (`[null]`) — all trigger unhandled PG `500`s instead of `400 InvalidCursorError`. Conversely, `int32` rejects valid `-2147483648`.
- **Fix:** Check `scope.open` across `around(scope)` in `db`/`inTransaction`/`transaction`/`afterCommit`. Harden `fitsColumn()` (fix `int32` min, bound `int16`/`int64`, validate enums & calendar dates, reject `null` and unknown kinds, cap cursor length).

#### H26 — [Bug — Reliability / Shutdown Race] `hinojs/outbox`: Infinite Poison-Pill Retries & Post-Shutdown DB Writes After `drain()` Timeout
- **Location:** [src/outbox/relay.ts](src/outbox/relay.ts#L120-L136), [L165-L186](src/outbox/relay.ts#L165-L186), [L234-L304](src/outbox/relay.ts#L234-L304)
- **Mechanics:**
  1. No `maxAttempts` / dead-letter mechanism: permanently failing messages (e.g. removed `@OnEvent` listener) retry forever, permanently consuming 50% of lane capacity (`half = 50`) and causing `#write()` to hot-loop `#pump()` whenever any fresh message succeeds.
  2. `Relay.stop()` only awaits `emit` promises in `lane.running`, not `job`/`broadcast`. If `drain()` hits its 5s timeout during a Redis stall, subsequent late rejections from `job`/`broadcast` invoke `#settle()` → `#write()` **after** `Database.onApplicationShutdown()` has closed the pool.
- **Fix:** Add configurable `maxAttempts` + dead-letter quarantine; in `stop()`, guard `#settle()`/`#write()` with a `#destroyed` flag and avoid claiming fresh batches during `drain()`.

#### H27 — [Bug — Memory Leak / Hang / Spoofing] `hinojs/events`: Empty Listener `Set` Leak, `redisTransport` Boot/Shutdown Hang, and Pub/Sub Spoofing + Amplification Loop
- **Location:** [src/events/index.ts](src/events/index.ts#L110-L133), [L155-L163](src/events/index.ts#L155-L163), [L253-L273](src/events/index.ts#L253-L273)
- **Mechanics:**
  1. `EventBus.on()`'s unsubscribe callback never deletes empty `Set`s from `#listeners` — leaking unbounded memory for dynamic per-entity/per-connection event names.
  2. `redisTransport` shares the `ioredis` instance configured with `maxRetriesPerRequest: null` (per BullMQ docs) with **no `readyTimeout`** on `subscribe()` and **no timeout/fallback** on `quit()`, hanging boot or shutdown forever if Redis is down.
  3. Any Redis publisher on the default `hino:events` channel can spoof arbitrary internal events (`queue.job.failed`, domain events), and a listener calling `broadcast()` on a received broadcast causes an infinite multi-instance amplification loop (`from !== this.#id` only stops 1-hop echo).
- **Fix:** Delete empty listener `Set`s; add `readyTimeout` and `quit()` timeout → `disconnect()` fallback; add optional HMAC signing + envelope validation + `AsyncLocalStorage` propagation-cycle guard.

#### H28 — [Bug / Security] `hinojs/queue`, `hinojs/schedule`, and `hinojs/tasks` High-Severity Gaps
- **`hinojs/queue`** ([src/queue/index.ts](src/queue/index.ts#L180-L211), [L384-L415](src/queue/index.ts#L384-L415), [src/queue/bullmq.ts](src/queue/bullmq.ts#L68), [src/queue/ids.ts](src/queue/ids.ts#L13)): `Queues.add()` and `MemoryQueueAdapter.add()` never call `_check()`/`checkJobId()` (only `Outbox` does!), `bullmq.ts:68` silently drops `id: ''`, `MemoryQueueAdapter` uses `\n`-delimited composite keys, and `checkJobId()` permits 2-colon IDs (`repeat:a:b`) that collide with BullMQ's internal Redis key namespace.
- **`hinojs/schedule`** ([src/schedule/index.ts](src/schedule/index.ts#L90-L98), [L290-L350](src/schedule/index.ts#L290-L350)): `lock: true` locks per tick (`job@ISO`), not per running execution, so `overlap: false` still runs **concurrently across instances** whenever a job exceeds its interval; and after a >60s GC/container stall, a lagging instance acquires the expired `job@ISO` lock and executes the stale tick a second time.
- **`hinojs/tasks`** ([src/tasks/index.ts](src/tasks/index.ts#L420-L422)): `consoleCommand` writes plaintext REPL history (which its own comment notes can contain secrets) to `~/.hino_console_history` with default `0o644` world-readable permissions and no opt-out env var. Pre-create/chmod `0o600` and allow disabling history.

---

## Section 3: Medium-Severity Findings

| ID | Area / Location | Issue & Recommended Fix |
| --- | --- | --- |
| M1 | **JWT JWKS** ([src/auth/jwt.ts](src/auth/jwt.ts#L173-L219), [L323-L328](src/auth/jwt.ts#L323-L328)) | Failed refresh in `finally` resets `fetchedAt = Date.now()`, extending stale/revoked keys by a full `cacheFor` (10 min) with no `maxStale` cap; `kid: ""` triggers network fetch; `!fetched.some(k => k.kid === kid)` ignores `fits(key, alg)`. Track `attemptedAt` separately, reject empty `kid`, check `fitting(fetched).length === 0`. |
| M2 | **JWT Boot Validation & Bearer Fallback** ([src/auth/jwt.ts](src/auth/jwt.ts#L165-L312)) | Empty `secret` / `secret()` returning `""`, invalid `alg`, `NaN` `cacheFor`/`cooldown`/`timeout` (permanently freezing JWKS cache!), and `aud: []` aren't validated at boot. Also `has(c)` vs `bearerOf(c)` whitespace mismatch causes `Authorization: Bearer` (empty) or tab-separated Bearer to silently fall back to cookies. |
| M3 | **`guardUnknownPaths` Oracle** ([src/app.ts](src/app.ts#L1022-L1046)) | Sorts controller prefixes by `b.path.length - a.path.length` instead of static-vs-param specificity, letting `@Controller('users/:veryLongParam')` match before `@Controller('users/admin')` (`@Roles('admin')`) and leaking 403-vs-404 route existence. Sort by segment specificity. |
| M4 | **`brace-auth` `asProblems`** ([src/brace-auth/index.ts](src/brace-auth/index.ts#L173-L187)) | Throwing `HttpException` after `next()` preserves stale `content-length`/`content-encoding`/`etag` headers from the prior `c.res`, truncating problem responses; `details[code]` lacks `Object.hasOwn`. |
| M5 | **Response Schema & `@Header()`** ([src/http/router.ts](src/http/router.ts#L835-L874), [src/http/view.ts](src/http/view.ts#L86-L87)) | Returning `null`/`undefined` or `reply(200, null)` skips response schema validation (turning missing entities into `204` or empty `200`); returning a `Response` skips `@Header()` decorators (dropping security headers like `Cache-Control: no-store`). |
| M6 | **`Content-Type` `\b` Regex** ([src/http/schema.ts](src/http/schema.ts#L190-L192)) | `FORM` and `JSON_TYPE` use `\b` instead of `(?:\s*;|$)`, accepting `application/json-evil` and `multipart/form-data-foo` (which parses as `{}` instead of `415`). |
| M7 | **Versioned Route Ordering** ([src/app.ts](src/app.ts#L951-L958)) | Route key does not normalize param names (`:userId` vs `:id`), allowing an unversioned route to shadow a header-versioned route. |
| M8 | **Shutdown & `ownAnswer()` & `HTTPException` 5xx & `renderErrorView`** ([src/app.ts](src/app.ts#L559), [src/http/own-answer.ts](src/http/own-answer.ts#L36), [src/http/exceptions.ts](src/http/exceptions.ts#L265), [src/http/view.ts](src/http/view.ts#L123)) | Uncaught rejection in `endStreams()`/`endSockets()` skips all `plugin.stop()` and `onApplicationShutdown()`; `ownAnswer()` defines non-configurable properties (crashes if stacked); Hono `HTTPException(500)` leaks internal `error.message`; `renderErrorView()` fallback bypasses `options.renderProblem`. |
| M9 | **`/health` Pool Exhaustion** ([src/app.ts](src/app.ts#L624-L663)) | Concurrent unauthenticated `/health` / `/health/ready` requests run all DB/Redis probes in parallel with no single-flight coalescing; `health.timeout` is not validated (`NaN` → 0ms timeout). |
| M10 | **WS `maxBuffered`, Revoked Callers & Pre-Guard Upgrades** ([src/ws/connection.ts](src/ws/connection.ts#L132-L174), [L340-L359](src/ws/connection.ts#L340-L359), [src/ws/hub.ts](src/ws/hub.ts#L253-L289)) | `maxBuffered` checks before adding `frame` and counts UTF-16 `.length` (up to 3× UTF-8 + 1 unbounded frame); `#open()` still runs `@Socket()` handlers for callers disconnected during guards or with already-aborted `req.raw.signal`, and logs `101` for destroyed sockets; `maxPerCaller` runs post-guard; unknown `event` names up to 64 KB are logged untruncated. |
| M11 | **`isWebSocket` Non-GET Method Confusion** ([src/node/sockets.ts](src/node/sockets.ts#L24-L25)) | `isWebSocket` does not check `request.method === 'GET'`; `@hono/node-server` rewrites non-GET `Upgrade: websocket` requests to `GET`, invoking `@Get()` handlers. |
| M12 | **`EventLog` & `SseId` Security** ([src/http/event-log.ts](src/http/event-log.ts#L44-L136), [src/http/sse.ts](src/http/sse.ts#L36-L44)) | Shared `EventLog` leaks global sequence counts across tenants and allows noisy-tenant eviction DoS, plus replays full backlog even when `signal.aborted` is already `true`. Exported `SseId` constructor does not forbid `\r`/`\n`, enabling SSE frame injection. |
| M13 | **Client SSE, Relative Path & Cookie Bugs** ([src/client/index.ts](src/client/index.ts#L188-L446), [src/mcp/operation.ts](src/mcp/operation.ts#L202-L269), [src/mcp/resources.ts](src/mcp/resources.ts#L95-L194)) | `readEvents()` accepts `null`/array as `ClientError.problem`, drops final `\r\r`-terminated events, and rescans `buffer` in $O(N^2)$; empty `buildPath('/:id?', {})` resolves to current browser page instead of `/`; `cookies` serializes `undefined` as `"undefined"` and overwrites `headers.cookie`; prototype lookups on `params`/`manifest`/`inParams`; MCP `GET` with `body` crashes, lone surrogate throws `URIError`, `failed(sent)` returns literal `"undefined"`, and `compileTemplate` uses `*` instead of `+`. |
| M14 | **BiDi RLO Filename Spoofing** ([src/storage/s3.ts](src/storage/s3.ts#L58-L70), [src/mail/message.ts](src/mail/message.ts#L51-L95)) | Neither strips Unicode format/BiDi override characters (`\p{Cf}`, e.g. `U+202E` RLO), allowing `invoice\u202Efdp.exe` to display as `invoiceexe.pdf` in `filename*=UTF-8''` and email clients. |
| M15 | **S3 & Disk Storage Hardening** ([src/storage/s3.ts](src/storage/s3.ts#L49-L349), [src/storage/disk.ts](src/storage/disk.ts#L19-L180)) | `CompleteMultipartUpload` HTTP `200 <Error>` is neither retried nor verified via `isStored()`; direct `s3Storage` calls skip `checkKey(key)` (allowing `../other-bucket` / `?acl` query injection) and have no `fetch` timeout; `signUpload` allows unsigned `Content-Encoding: gzip` / `x-amz-acl: public-read`; `diskStorage` omits `isContentType` check and doesn't catch `ELOOP` on Unix or `lstat` in `begin()` on Windows. |
| M16 | **Upload Limits & Deadlock** ([src/upload/index.ts](src/upload/index.ts#L81-L112), [L193-L195](src/upload/index.ts#L193-L195)) | Negative/non-integer `maxFiles`/`maxFields` bypass `@fastify/busboy`'s `===` checks; leaving a locked file stream partially read (`getReader().read()` then `continue`) permanently deadlocks the request. |
| M17 | **Mail Validation, Size, Retries & SMTP** ([src/mail/index.ts](src/mail/index.ts#L155-L258), [src/mail/message.ts](src/mail/message.ts#L101), [src/mail/smtp.ts](src/mail/smtp.ts#L39-L131)) | `prepare()` doesn't call `checkKey(key)` (invalid keys retry 8× over 1 hour); `MOST_ATTACHED` ignores inline attachments & doesn't cap attachment count or cancel opened streams on partial `Promise.all` failure; partial `450` retry duplicates delivered recipients if `queues.add` transiently fails; unencoded `%` in SMTP URL password throws raw `URIError`; `EMESSAGE` size errors retry 8× and empty `rejectedErrors: []` falsely marks non-5xx permanent. |
| M18 | **Webhooks Replay Documentation** ([src/webhooks/index.ts](src/webhooks/index.ts#L202-L304)) | No built-in delivery-ID deduplication or JSDoc warning against replays within the 5-minute tolerance window (or indefinitely for GitHub webhooks, which carry no timestamp). |
| M19 | **Rate Limit / Cache / Lock / Idempotency / i18n Mediums** ([src/rate-limit/store.ts](src/rate-limit/store.ts#L56-L87), [src/cache/cache.ts](src/cache/cache.ts#L144-L240), [src/cache/store.ts](src/cache/store.ts#L161), [src/lock/store.ts](src/lock/store.ts#L30-L91), [src/idempotency/keeper.ts](src/idempotency/keeper.ts#L164-L408), [src/i18n/index.ts](src/i18n/index.ts#L154-L282)) | Rate-limit `memoryStore` evicts live long-window entries before sweeping expired short-window entries; `Cache` circuit breaker ignores immediate errors & lacks `#probing` gate, `redisStore.deleteTags` overflows Lua `unpack` past ~8k tags, singleflight shares caller `AbortError`; `lock` `redisStore.acquire` fails open (`Number(false) === 0`) on non-`null` falsy replies and `memoryStore` never sweeps; `idempotency` strips `Content-Language`/`Vary` if a guard read i18n and permanently breaks retries on locked streams; `i18n` sets wrong `Content-Language` on untranslated validation errors, passes unbounded `Accept-Language` to Hono ($O(N \cdot M)$), and fails on regional base tags (`pt` → `pt-BR`), underscore locales (`de_AT`), and duplicate case tags. |
| M20 | **Drizzle / Outbox / Queue / Schedule / Events / Tasks Mediums** ([src/drizzle/index.ts](src/drizzle/index.ts#L253-L1077), [src/drizzle/zod.ts](src/drizzle/zod.ts#L25-L36), [src/outbox/relay.ts](src/outbox/relay.ts#L265-L358), [src/queue/index.ts](src/queue/index.ts#L199-L490), [src/queue/bullmq.ts](src/queue/bullmq.ts#L131-L134), [src/schedule/index.ts](src/schedule/index.ts#L43-L350), [src/events/index.ts](src/events/index.ts#L296-L304), [src/tasks/index.ts](src/tasks/index.ts#L88-L145)) | Drizzle: concurrent savepoint rollback check skipped without outbox rows (`afterCommit` fires for rolled-back writes), missing `Object.hasOwn` on `columns`/`constraints`, unbounded `page`/`cursor` in `zod.ts` (offset overflow 500), $O(N^2)$ enlist array copies. Outbox: `flush()` hangs forever after transient `#write()` error when polling is inactive. Queue: `MemoryQueueAdapter.add()` leaks job ID if `structuredClone` throws, unvalidated `concurrency: 0` / uncapped `2**attempt` 32-bit timer overflow (1ms retry storm), `bullmq().close()` uses `Promise.all`. Schedule: `LOCK_WAIT` timeout can lose a tick cluster-wide & pollutes `state.active`; cron expressions aren't validated until `start()`. Events: `_drain()` single pass misses chained shutdown events. Tasks: `--no-help` executes the command, null-prototype stripped in `read()`, duplicate/invalid `short` flags misreported as `UsageError`. |
| M21 | **Logger, `error-for-log`, `braceml`, DI, OpenAPI, Vite & CI Mediums** ([src/logger.ts](src/logger.ts#L75-L203), [src/error-for-log.ts](src/error-for-log.ts#L74-L163), [src/braceml/index.ts](src/braceml/index.ts#L59-L86), [src/di/container.ts](src/di/container.ts#L146-L349), [src/config.ts](src/config.ts#L36), [src/openapi/index.ts](src/openapi/index.ts#L231-L331), [src/vite/index.ts](src/vite/index.ts#L35-L45), [.github/workflows/ci.yml](.github/workflows/ci.yml#L22-L140), [.github/dependabot.yml](.github/dependabot.yml)) | Logger misses `pass`/`smtpPass`/`bearer`/`auth`/`csrf`/`sshKey`, URLs/DSNs with credentials, raw header arrays, and PG `invalid input syntax ...: "<val>"` / `internalQuery`; `bare()` lacks `try/catch` + cycle set (exponential blowup on `AggregateError`), and circular arrays in `withoutData()` lose the error; `braceml` `check()` lacks `realpath` containment and crashes on `undefined` `errorViews`; DI `useExisting` cycles stack-overflow and bypass `scopeOf()`/`lazy()` checks, plus unhandled rejection on async singleton/config and dangling `#multi` on failed registration; OpenAPI `filesOf()` stack-overflows on recursive schemas and `#reserve()` merges colliding `$defs` before `$ref` rewrite; Vite `decorators()` misses `\node_modules\` on Windows, breaks `.tsx` JSX transforms (`react-jsx`/`hono/jsx`), and breaks on `/g` regexes; CI leaves `redis`/`postgres` images unpinned by digest, omits `persist-credentials: false` & `timeout-minutes`, and Dependabot omits `packages/create-hinojs/template`. |

---

## Section 4: Low-Severity Bugs & Tooling / Packaging Issues

1. **Biome & TypeScript config** ([biome.json](biome.json), [tsconfig.json](tsconfig.json)): Exclude `.claude` (so worktrees don't break `pnpm lint`), include `scripts/**`, exclude `!examples/repository/migrations` and `!examples/outbox/migrations`, and add `vitest.config.ts` to root `tsconfig.json`.
2. **Guide & Pack Scripts** ([scripts/check-guides.mjs](scripts/check-guides.mjs#L28-L198), [scripts/check-pack.mjs](scripts/check-pack.mjs#L19), [scripts/check-starter.mjs](scripts/check-starter.mjs#L53-L102), [scripts/website.mjs](scripts/website.mjs#L176)): `check-guides.mjs` omits 6 exported subpaths (`braceml`, `mcp`, `brace-auth`, `vite`, `queue/bullmq`, `client/manifest`) and is nearing its `pass < 40` convergence cap; `check-pack.mjs` doesn't verify `packages/create-hinojs` and uses `indexOf('\n{')` instead of `lastIndexOf`; `website.mjs` interpolates `section.title` unescaped.
3. **`create-hinojs` template** ([packages/create-hinojs/template/src/main.ts](packages/create-hinojs/template/src/main.ts#L5), [packages/create-hinojs/index.js](packages/create-hinojs/index.js#L14-L78), [packages/create-hinojs/template/README.md](packages/create-hinojs/template/README.md)): `Number(process.env.PORT ?? 3000)` turns `PORT=""` into `0` (ephemeral port); `cd` output only quotes spaces, not other shell metacharacters; `README.md` omits `src/task.ts`.
4. **Minor runtime edge cases**:
   - `@Permission(r, a)` creates a fresh class per call, breaking `together()` deduplication/order checks ([src/auth/permissions.ts](src/auth/permissions.ts#L215-L238)).
   - `@All()` route can silently shadow a stricter method-specific route ([src/http/router.ts](src/http/router.ts#L619-L627)).
   - `rawBody()` returns `500` instead of `400` on client-truncated bodies ([src/http/raw-body.ts](src/http/raw-body.ts#L50-L56)); `discard()` drains up to 64 MiB with no deadline ([src/http/discard.ts](src/http/discard.ts#L10-L20)).
   - `queryOf()` uses `{}` instead of `Object.create(null)` ([src/http/schema.ts](src/http/schema.ts#L177-L188)); `ConsoleLogger` `entry` uses `{}` (vulnerable to `__proto__` field) ([src/logger.ts](src/logger.ts#L266)).
   - `betterAuthPlugin` only mounts `GET`/`POST`, rejecting `OPTIONS` preflight and `PUT`/`PATCH`/`DELETE` plugin endpoints ([src/better-auth/index.ts](src/better-auth/index.ts#L193)).
   - `whenRequestEnds()` drops `c.error` on non-SSE routes and leaks request scopes on error/notFound when `!deps.endsOutside` ([src/http/request-scope.ts](src/http/request-scope.ts#L86-L94)).
   - `parseConfig()` shallowly freezes nested objects and doesn't guard `null` path segments ([src/config.ts](src/config.ts#L34-L51)).
   - `otel()` ignores `clientAddress` when an external HTTP instrumentation span exists and doesn't pick up late-registered metrics SDKs ([src/otel/index.ts](src/otel/index.ts#L232-L267)).
   - `node/sockets.ts` overwrites `tooLarge` on secondary errors ([src/node/sockets.ts](src/node/sockets.ts#L86-L90)); multi-version `@Socket()` room key depends on version array order ([src/ws/hub.ts](src/ws/hub.ts#L144-L169)); `EventLog` heartbeat timer isn't `.unref()`'d ([src/http/event-log.ts](src/http/event-log.ts#L111)).
   - `webhooks/index.ts` `standard`/`svix` split `/ +/` breaks when proxies join duplicate headers with `", "` ([src/webhooks/index.ts](src/webhooks/index.ts#L101)).
   - `mail/index.ts` calls `unknownField(job)` before `try/catch` (non-object Redis corruption retries 8× instead of `UnrecoverableJobError`) ([src/mail/index.ts](src/mail/index.ts#L149)).
   - `drizzle` `Repository` `version` accepts floating-point columns (`real`/`doublePrecision`) ([src/drizzle/index.ts](src/drizzle/index.ts#L720)).
   - `work.ts` `runInside()` logs duplicate errors when a plugin calls `run()` 3+ times ([src/work.ts](src/work.ts#L56-L73)).

---

## Section 5: Missing Features & Architectural Improvements

1. **Outbox Dead-Lettering & Observability:** Add a dead-letter state (`maxAttempts`, `failedAt`/`lastError` excluded from the partial due index, and an inspection/replay helper) so poison pills never silently halve throughput forever.
2. **Webhook Replay-Protection Integration:** Provide an optional replay-store hook (backed by `idempotency`/Redis/memory or a one-liner recipe using `webhook-id` / `svix-id`) so webhook consumers don't have to hand-roll deduplication.
3. **Isolated Service Unit-Testing Helper in `hinojs/testing`:** Because field `inject()` forbids `new UserService(fakeRepo)`, exporting a lightweight `createTestContainer({ providers, overrides })` / `instantiate()` helper lets developers unit-test services in milliseconds without booting a full HTTP `App`.
4. **Per-Tenant / Keyed `EventLog` Helper & Byte Cap:** Multi-tenant SSE apps currently have to choose between leaking sequence activity + eviction across tenants on a shared `EventLog` or manually managing a `Map<tenantId, EventLog>` with LRU eviction.
5. **Cross-Instance Non-Overlapping `@Cron` Lease Mode:** Document clearly that per-tick `lock: true` prevents duplicate *ticks* but not cross-instance *overlap* when runs exceed the interval, and consider adding an opt-in job-level mutex (`lock: 'exclusive'`) backed by `Locks`.
6. **Caller `AbortSignal` Support in `Locks.run()` & Request Timeouts in `s3Storage()`:** Both lack cancellation/timeout plumbing for real-world network partitions and client disconnects.
7. **Package Surface Strategy Before `1.0`:** `package.json` now carries **35 subpath exports** and **17 optional peer dependencies** (including `drizzle-orm` RC, `better-auth`, `@modelcontextprotocol/sdk`, `bullmq`, `nodemailer`, `ws`, `@braceml/html`). Before committing to `1.0` semver, decide whether fast-moving adapters stay in `hinojs` (where any peer breaking change forces a `hinojs` major bump) or split into scoped packages (`@hinojs/*`).

---

## Prioritized Remediation Roadmap

### Priority 0 — Fix Immediately (Security & Data Loss)
- **C1** (`src/mcp/operation.ts`): Pin the target `RouteInfo` on synthetic MCP requests and apply `versionHeaders` after `call.headers`.
- **C2** (`src/drizzle/index.ts`): Block `isNull: false`, `isNotNull: false`, and `EmptyFilter` in `#matching()` + verify `WHERE` presence.
- **H1–H6** (`src/auth/*`, `src/http/router.ts`, `src/better-auth`, `src/brace-auth`): Namespace `CALLER` + fix `Auth.find()`, bypass `READ` cache on WS/SSE for `Checks.of()`, reject `@Public()`+`@Roles()` and subclass `@Public()` leaks, add default cross-site protection to `betterAuthPlugin`, fix `sendRenewed` cookie-name deduplication, and fix `braceAuthPlugin` `apiKeys` `crossSiteSafe`/session-marker split.
- **H7** (`src/http/body-limit.ts`, auth plugins): Remove `Content-Length` early return, enforce against `bodyCache`, switch auth plugins to `limitBody()` + `checkBodyLimit()`.
- **H11, H14, H19, H22, H23, H24**: Fix `mcp({ allowedOrigins: [] })`, `i18n` `mark()` `Vary: Origin` clobbering, `mail` `stored.contentType` MIME injection, `forLog()` / `ConsoleLogger` redaction bypass, `openapi` `?version=` & pinned Swagger UI, and `otel()` inbound `baggage` stripping.

### Priority 1 — Fix Before Next Minor Release (Stability, DoS & Resource Leaks)
- **H8–H10, H12–H13**: SSE `HEAD` leak & `opening` `orStopped`, WS `Promise.race` unhandled rejection + `isSameHost` scheme/proxy check + `#work()` re-entrancy + `ClientSocket` frame safety.
- **H15–H18**: `idempotency` `memoryStore` `maxSize` enforcement, `rate-limit` `#watchGuards` shared store check, `cache` `redisStore` `fill(undefined)` no-op, `lock` retry math & `answerOf()` circuit breaker.
- **H20–H21, H25–H28**: `uploadParts()` epilogue/race fix, `s3Storage.get()` recursion bound, Drizzle closed-scope & cursor validation, Outbox dead-lettering & shutdown race, Events listener leak + Redis timeouts + loop guard, Queue ID checks, Schedule stale-tick guard, Tasks `0o600` REPL history.

### Priority 2 — Stabilization & Hardening
- Address **M1–M21**, **L1–L4**, and add regression tests for each (following the strong pattern already established in [test/audit.test.ts](test/audit.test.ts) and [test/audit-0.23.1.test.ts](test/audit-0.23.1.test.ts)).
