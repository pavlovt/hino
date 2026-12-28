# Hino (`hinojs` `0.58.1`) — Detailed Project, Security & Documentation Audit

> **Answered by M50 in [PLAN.md](PLAN.md)** ("M50. The audit of 0.58.1"). It has a step for each finding
> that is fixed, and the list "Not taken over" with the reason for each finding that is not: decided
> before, does not hold, or declined for what it is. A later audit that finds one of them again should
> read that reason first.

- **Audited version:** `hinojs` `0.58.1` (commit `6b67ffe`, 2026-12-28)
- **Scope:** 145 source files in `src/`, 65 guides in `docs/`, `packages/create-hinojs/`, `scripts/`, `.github/`, plus live baseline checks (`pnpm lint`, `pnpm typecheck`, `pnpm check:guides`, `pnpm check:pack`).

## Executive Summary & Live Baseline Checks

Hino `0.58.1` (145 source files in `src/`, 65 guides in `docs/`, `packages/create-hinojs/`) shows unusually strong engineering discipline: compile-at-boot single-closure routes, TC39 decorator metadata with inheritance safety, RFC 9457 `problem+json` errors, strict `forLog` redaction, route pinning for MCP, parameterized SQL + `completeFilter` write guards in Drizzle, atomic Redis Lua scripts, and well-tested guides.

| Baseline Check | Result | Notes |
| --- | --- | --- |
| `pnpm lint` | Pass (exit `0`) | 962 files checked; 1 info diagnostic in [test/types/graphql-document.types.ts](test/types/graphql-document.types.ts#L304) (`noUselessLoneBlockStatements`). Note `scripts/**` is excluded from Biome. |
| `pnpm typecheck` | Pass (exit `0`) | Clean (`vitest.workers.config.ts` is excluded from [tsconfig.json](tsconfig.json#L31-L39)). |
| `pnpm check:guides` | Pass (exit `0`) | 379 blocks compiled, 98 skipped — **however**, a pre-rename regex bug silently skips broken `hinojs/*` imports (see D1 below). |
| `pnpm check:pack` | Pass (exit `0`) | 845 files, all 84 `exports` files present (`packages/create-hinojs` is not checked). |
| Docs link & index check | Pass | 0 broken internal links/anchors across all 65 `docs/*.md` files; all 42 `package.json` exports appear in `docs/`. |

Even on this strong base, a line-by-line review of `src/`, `docs/`, `packages/create-hinojs/`, `scripts/`, and `.github/` uncovered **11 High**, **26 Medium**, and **22 Low** concrete bugs, security gaps, and CI/doc issues, plus **6 strategic pre-1.0 improvements**.

---

## 1. High-Severity Security & Reliability Issues

### H1. GraphQL field-level guard cache is not invalidated on `renewRequest(c)` (Security — Authz Bypass)
- **Where:** [src/graphql/fields.ts](src/graphql/fields.ts#L357-L375), [src/graphql/run.ts](src/graphql/run.ts#L55-L58), [src/graphql/subscriptions.ts](src/graphql/subscriptions.ts#L430-L435)
- **Problem:** `guardField()` caches guard results in `asked = new WeakMap<object, Map<FieldRow, true | Promise<void>>>()` keyed on `c`, without registering `onRenew(c, ...)`. `renewRequest(c)` runs between sequential root mutations and before every subscription event to refresh request-scoped state/loaders, **but `asked.get(c)` is never cleared**:
  1. In a sequential mutation `mutation { a: adminAction { secret }, revokeSelf, b: adminAction { secret } }`, `b: adminAction` (and any guarded `@ResolveField()` cached during `a`) hits `states.get(row) === true` and skips its guards even after `revokeSelf` revoked the caller's role/session.
  2. In long-lived GraphQL subscriptions (default `maxAge` 1 hour, or unlimited), `@ResolveField()` guards on yielded payload types run only on the first event and never re-run on subsequent events.
- **Fix:** When creating `states` for `key === c` in `guardField()`, call `onRenew(c, () => states.clear())`.

### H2. GraphQL `__*` exemption bypasses `depthLimit`, `rootFieldLimit`, and `costCheck` for `__schema`/`__type` subtrees (Security — DoS)
- **Where:** [src/graphql/limits.ts](src/graphql/limits.ts#L44-L47), [src/graphql/limits.ts](src/graphql/limits.ts#L81-L83), [src/graphql/cost.ts](src/graphql/cost.ts#L293-L294)
- **Problem:** All three rules skip any field starting with `__` without recursing into its `selectionSet`. Whenever `introspection: true` is enabled, deeply nested recursive introspection (`__schema { types { fields { type { ofType { ... } } } } }`), dozens of aliased `__schema`/`__type` roots, or DAG fragment amplification under `__schema` all compute depth `0`, root fields `0`, and cost `0`, bypassing every query limit.
- **Fix:** Exempt only `__typename` (a scalar leaf). Measure depth, root-field aliases, and cost for `__schema` and `__type` subtrees (or apply dedicated introspection depth/field caps sufficient for GraphiQL).

### H3. Rate-limit pre-guard refusal lockout (`#refused`) is process-local (Security — Multi-Instance / Serverless Brute-Force Bypass)
- **Where:** [src/rate-limit/limiter.ts](src/rate-limit/limiter.ts#L83), [src/rate-limit/limiter.ts](src/rate-limit/limiter.ts#L260-L316)
- **Problem:** `#watchGuards()` only checks the in-memory `this.#refused.get(key)` map before calling `next()`, never querying the shared Redis store upfront. The shared store is only consulted *after* a guard fails. Across `N` load-balanced instances (or serverless isolates), an IP locked out on Instance 1 still enters the auth guards on Instance 2; if a credential guess succeeds on Instance 2, `#watchGuards` exits early without checking Redis and **authenticates a locked-out caller** (and wrong guesses still execute guard work / password hashing once per instance).
- **Fix:** Add an optional `peek?(key)` method to `RateLimitStore` (implemented on `redisStore` via `GET` + `PTTL` or a small Lua script). Check `#refused` as a fast local cache, and query `store.peek()` before entering guards when a shared store is configured.

### H4. Guard bypass and guard bleed on mounted routers (`src/app.ts`) (Security / Access Control)
- **Where:** [src/app.ts](src/app.ts#L898-L930), [src/app.ts](src/app.ts#L1164-L1178), [src/app.ts](src/app.ts#L1230)
- **Problem:**
  1. **Wildcard mount guard bypass:** `mount.path` is not checked for trailing `*`. If mounted at `'/auth/*'` (a standard Hono pattern), guards register at `hono.use('/auth/*/*', ...)` while `hono.route('/auth/*', router)` matches `GET /auth` directly — **completely bypassing mount guards** and request-scope cleanup. The same bug affects `guardUnknownPaths` (`app.ts:1230`) when a controller prefix ends in `*`.
  2. **Guard bleed onto `@Public()` routes:** Installing mount guards via root `hono.use(joinPath(mount.path, '*'), ...guards)` causes any guarded mount at `'/'` (or a shared prefix like `/api`) to execute its guards ahead of subsequent `public: true` mounts and `@Public()` controller routes under that prefix, with `ExecutionContext.route` misreported as `(mounted router)`.
- **Fix:** Reject wildcards in `mount.path` (or avoid appending a duplicate `*`), and scope mount guards to the mounted router's own routes rather than a broad root `hono.use(mount.path + '/*', ...)`.

### H5. Cross-origin JSON CSRF via omitted `Content-Type` header (Security — CSRF)
- **Where:** [src/http/schema.ts](src/http/schema.ts#L257-L277)
- **Problem:** `bodyOf()` only checks `Content-Type` inside `if (type)`. When `Content-Type` is omitted and the body is non-empty, it falls through to `JSON.parse(text)`. Under the Fetch standard, a cross-origin `fetch(url, { method: 'POST', mode: 'no-cors', credentials: 'include', body: new Blob([json], { type: '' }) })` omits `Content-Type`, triggers **no CORS preflight**, attaches cookies, and delivers arbitrary nested JSON payloads. Additionally, every `body` route unconditionally accepts `application/x-www-form-urlencoded` and `multipart/form-data` (CORS-simple types) with no opt-out for JSON-only APIs.
- **Fix:** After `if (text === '') return undefined`, if `!type`, throw `UnsupportedMediaTypeException`. Consider adding an app/route option to disable implicit form parsing on JSON-only endpoints.

### H6. `bodyLimit` bypasses on `@Options()`, `knowRequest`-less apps, and non-HTTP/1.1 transports (Security — DoS)
- **Where:** [src/http/router.ts](src/http/router.ts#L390), [src/http/router.ts](src/http/router.ts#L593), [src/http/body-limit.ts](src/http/body-limit.ts#L38-L41), [src/http/body-limit.ts](src/http/body-limit.ts#L85-L93), [src/app.ts](src/app.ts#L1109-L1128)
- **Problem:**
  1. `WITH_BODY` omits `'OPTIONS'` (which legally carries bodies per RFC 9110 §9.3.7) and does not apply `settings.bodyLimit` when a non-`WITH_BODY` route explicitly declares a `body` schema.
  2. When no global middleware/accessLog/trustProxy/plugin hooks are registered, `knowRequest(c)` is never called (`KNOWN.get(c)` is `undefined`), so `isReplaced(c)` is always `false`; a plugin `before` step that replaces `c.req.raw` (e.g., decompressing a body) bypasses stream counting.
  3. On non-HTTP/1.1 transports (Cloudflare Service Bindings, `app.fetch()` with a `ReadableStream`), returning early whenever `Content-Length <= max` skips stream counting, allowing a spoofed small `Content-Length` with an arbitrarily large stream body.
- **Fix:** Add `'OPTIONS'` to `WITH_BODY` and apply `bodyLimit` whenever `schemas.body` is set; restrict the `Content-Length` fast-path skip to verified Node HTTP/1.1 (`incoming?.httpVersionMajor === 1`) when `KNOWN.has(c)` is true, otherwise always wrap `raw.body` with `count()`.

### H7. `ownAnswer()` resurrects stripped `Cache-Control` / `Content-Length` / `Content-Encoding` headers on errors (Bug / Security — Cache Poisoning & Framing)
- **Where:** [src/http/own-answer.ts](src/http/own-answer.ts#L57-L68), [src/app.ts](src/app.ts#L782-L800)
- **Problem:** On `@Idempotent()` and `webhookSignature({ once })` routes, `ownAnswer()` wraps `c.res`'s setter. When `onError` calls `forgetBody(c)` (`c.res = undefined`) to discard prepared headers (`Cache-Control: public`, `Content-Length`, `Content-Encoding`), `ownAnswer`'s setter executes `if (isInside()) answer = real('res')` even when `response === undefined`. Reading `c.res` in Hono v5 immediately materializes a fresh `Response` with `#preparedHeaders`, causing `forgetBody()`'s next line to copy the stripped headers back onto the error response.
- **Fix:** Change [src/http/own-answer.ts](src/http/own-answer.ts#L66) to `if (isInside()) answer = response === undefined ? undefined : real('res')`.

### H8. Unhandled promise rejection crashes Node process on WebSocket handshake timeout or shutdown (Bug — DoS / Crash)
- **Where:** [src/ws/hub.ts](src/ws/hub.ts#L204-L220), [src/ws/connection.ts](src/ws/connection.ts#L233-L238)
- **Problem:** `await Promise.race([next(), refused])` attaches no `.catch()` handler to `next()`. If `refused` rejects first (30s open timeout or server shutdown) and `next()` subsequently throws (guaranteed when `#open()` resumes and hits `if (conn.ended) throw this.#gone()`), Node emits an unhandled rejection and crashes the process.
- **Fix:** Capture `const proceeding = next(); proceeding.catch(() => {})` before `await Promise.race([proceeding, refused])`.

### H9. Revoked/signed-out pending WebSocket flushes buffered frames before closing (Security — Data Leak)
- **Where:** [src/ws/connection.ts](src/ws/connection.ts#L183-L198), [src/ws/hub.ts](src/ws/hub.ts#L528-L531)
- **Problem:** While a socket is `'pending'`, `Sockets.disconnect(caller)` calls `conn.shut(4401, 'Signed out')`, which records `#closeWhenOpen` without clearing `#line`. When `opened(wire)` runs, it unconditionally flushes `for (const frame of line) wire.send(frame)` **before** executing `if (asked) this.shut(...)`, transmitting buffered private/room frames to the revoked client prior to close `4401`.
- **Fix:** Add a `dropQueued` parameter to `shut()` (clearing `#line` and `#lineSize`), and set `dropQueued = true` in `Hub.signOut()` and `#open()`'s signed-out branch.

### H10. `openapi()` lacks a production guard for Swagger UI and bypasses global `guards` / `requireGuards` (Security — Exposure)
- **Where:** [src/openapi/index.ts](src/openapi/index.ts#L615-L685)
- **Problem:** Unlike `graphql({ ui })` ([src/graphql/page.ts](src/graphql/page.ts#L229)), `openapi({ ui })` has no `NODE_ENV === 'production'` gate, registers `/openapi.json` and Swagger UI directly on `app.hono` (bypassing global `guards` and `requireGuards: true`), and serves Swagger UI HTML without `X-Frame-Options: DENY` or CSP `frame-ancestors 'none'`.
- **Fix:** Add `uiInProduction?: boolean` (default `false` in production), support `guards`/`public` options enforced by `app._requireGuards`, and set `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'` on the UI page.

### H11. CI/CD Supply Chain: `publish.yml` publishes unverified/prerelease builds as `latest`, and `audit.yml` skips all peer/runtime deps (Security — CI/CD)
- **Where:** [.github/workflows/publish.yml](.github/workflows/publish.yml#L6-L71), [.github/workflows/audit.yml](.github/workflows/audit.yml#L31-L41), [.github/dependabot.yml](.github/dependabot.yml#L4-L30)
- **Problem:**
  1. `publish.yml` triggers on *any* published release (including prereleases like `v0.59.0-rc.1`) and runs `npm publish ... --access public` without `--tag`, promoting prereleases to `latest`. It runs no tests/typecheck/lint/`check:pack`/`llms` check and has no protected GitHub `environment`. Worse, line 71 runs `npm publish create-hinojs` with `if: ${{ !cancelled() }}`, publishing a broken starter pointing to an unpublished `hinojs` version if the first publish fails. It also omits explicit `--provenance`.
  2. `audit.yml:34` runs `pnpm audit --prod` as its blocking check, but `package.json` only puts `@standard-schema/spec` in `dependencies` — all 19 runtime integrations (`hono`, `drizzle-orm`, `better-auth`, `graphql`, `bullmq`, `ws`, `@modelcontextprotocol/sdk`, etc.) live in `peerDependencies`/`devDependencies`, where line 39 sets `continue-on-error: true` on PRs. Neither `audit.yml` nor `dependabot.yml` covers `integrations/pnpm-lock.yaml` or `bench/frameworks/pnpm-lock.yaml`.
- **Fix:** Guard prereleases (`--tag next` or skip), require a protected `npm` environment + full verification in `pack`, remove `if: ${{ !cancelled() }}` from the `create-hinojs` publish step, pass `--provenance`, fail PR audits on high/critical workspace advisories, and add `integrations` and `bench/frameworks` to `audit.yml` and `dependabot.yml`.

---

## 2. Medium-Severity Bugs & Security Weaknesses

### Core HTTP, DI, Runtime & Cloudflare Workers
- **M1 — Numeric `trustProxy` trusts `X-Forwarded-For` when peer IP is `undefined`:** In [src/http/client-address.ts](src/http/client-address.ts#L122), `(hop) => hop < option` omits `address !== undefined &&` (unlike CIDR `trustProxy` on line 135), allowing IP/proxy-header spoofing if `peerOf(c)` is `undefined`.
- **M2 — Cloudflare `isForSocket()` misroutes normal HTTP requests to global `HinoSockets` DO:** [src/cloudflare/sockets.ts](src/cloudflare/sockets.ts#L141-L147) uses `matched.some(...)`; if `@Get('/rooms/list')` is shadowed by `@Socket() @Get('/rooms/:id')` (or across header API versions), an `Upgrade: websocket` header funnels normal HTTP traffic into the single-instance DO (DoS + wrong singleton state). Check only the first answering route matching the request's API version.
- **M3 — `Scope.REQUEST` provider resolved after `endRequest()` leaks resources:** [src/di/container.ts](src/di/container.ts#L310-L325) checks `request.over` (socket-only) but not `request.ended`, so resolving a new request-scoped provider inside `onRequestEnd()` / `whenRequestEnds()` / post-`next()` `aroundRequest` never runs its `onRequestEnd()`.
- **M4 — `@Sse()` graceful shutdown race & header-throw generator leak:** [src/http/sse.ts](src/http/sse.ts#L392-L419) calls `streams.starting()` only *after* an `async` handler resolves; `app.close()` during an `await` inside the handler can shut down pools before the stream starts. Also, a throw on `c.header(...)` (line 402) after `iterator.next()` skips `iterator.return()`.
- **M5 — `HinoStore` DO unawaited `setAlarm()`:** [src/cloudflare/objects.ts](src/cloudflare/objects.ts#L280-L289) calls `void this.#wakeAt(kept.until)` without `this.ctx.waitUntil()` or `.catch(() => { this.#alarm = null })`; a transient alarm failure causes an unhandled rejection and permanently suppresses future expiration alarms until eviction.
- **M6 — `waitUntil()` silently disabled inside `HinoSockets` DO:** [src/cloudflare/index.ts](src/cloudflare/index.ts#L169-L172) and [src/cloudflare/socket-object.ts](src/cloudflare/socket-object.ts#L127-L129) exit the `AsyncLocalStorage` store to clear `invocation()`, which also turns `keepBackground`/`waitUntil()` into a no-op inside the DO. Separate `perInvocation` from the `ctx` reference.

### Auth, WebSockets, Uploads, Storage, Views & Mail
- **M7 — `betterAuthPlugin` `isForeign()` lacks scheme check and Host normalization:** [src/better-auth/index.ts](src/better-auth/index.ts#L136-L143) compares `new URL(origin).host !== c.req.header('host')` verbatim — allowing `http://` → `https://` scheme downgrade when `Sec-Fetch-Site` is absent, and falsely rejecting uppercase `Host` or explicit `:443`/`:80`. Also, when `basePath` is `'/'`, `baseOf(trust)` is `''`, making `c.req.path.startsWith('/')` disable `OwnPagesOnly` globally ([line 157](src/better-auth/index.ts#L157)).
- **M8 — `jwtAuthenticator` `has(c)` vs `bearerOf(c)` falls back to cookie auth on malformed Bearer:** [src/auth/jwt.ts](src/auth/jwt.ts#L370-L381) matches `has(c)` more permissively than `bearerOf(c)`. A request with `Authorization: Bearer a.b.c extra` plus a session cookie claims the request in `firstOf()` and silently authenticates via cookie instead of rejecting the malformed header.
- **M9 — `braceAuthPlugin` `OwnPagesOnly` `/callback` exemption is overbroad and fragile on root/colliding mounts:** [src/brace-auth/index.ts](src/brace-auth/index.ts#L229-L231), [L362-L366](src/brace-auth/index.ts#L362-L366) exempts *any* path under `${path}/` ending in `/callback` (including non-OAuth controller routes), breaks when `path` is `'/'`, and drops `PLACE.path` if another public mount shares the same suffix.
- **M10 — Unbounded inbound WebSocket `#waiting` queue when `rate: false` or under TCP bursts:** [src/ws/connection.ts](src/ws/connection.ts#L264-L312) does not cap queued inbound bytes in `this.#waiting` (unlike outbound `maxBuffered` or Cloudflare `wireOf`).
- **M11 — `uploadParts()` concurrent `reader.read()` race:** [src/upload/index.ts](src/upload/index.ts#L147-L191) calls `discard(reader)` in `fail()` while `pump()` is awaiting `reader.read()`, and `pump()` does not re-check `if (failure)` before calling `parser.write()`/`parser.end()`, potentially emitting unclosed file streams after `fail()` ran.
- **M12 — `s3Storage()` presigned PUT unsigned headers, plaintext `http://`, and multipart ETag recovery:**
  - [src/storage/s3.ts](src/storage/s3.ts#L405-L410): `signUpload()` leaves `Content-Encoding` and `x-amz-acl` unsigned; uploading with `Content-Encoding: gzip` permanently DoSes `storage.get(key)` ([line 387](src/storage/s3.ts#L387)), and `x-amz-acl: public-read` exposes objects if `BucketOwnerEnforced` is off.
  - [src/storage/s3.ts](src/storage/s3.ts#L106-L119), [L328](src/storage/s3.ts#L328): silently allows remote plaintext `http://` (with `UNSIGNED-PAYLOAD`), and `signed.href.replaceAll('+', '%20')` rewrites `+` in the path, not just `signed.search`.
  - [src/storage/s3.ts](src/storage/s3.ts#L240-L242): `complete()` ETag recovery assumes lowercase 32-hex MD5 part ETags, breaking under SSE-KMS or uppercase ETags.
- **M13 — `braceml()` boot `check()` omits views-directory containment check:** [src/braceml/index.ts](src/braceml/index.ts#L57-L64) does not verify `realpathSync.native` containment (unlike runtime `renderer.render()`), allowing `@Render('../outside')` or symlinks to pass boot and fail with 500 at runtime (and `views: ''` silently resolves to `process.cwd()`).
- **M14 — `Mailer.#load()` leaks open attachment streams on partial failure, and `prepare()` permits `/` and `\` in attachment filenames:** [src/mail/index.ts](src/mail/index.ts#L318-L325) does not cancel sibling `stored.stream`s if one rejects or enforce `MOST_ATTACHED` while reading; [src/mail/message.ts](src/mail/message.ts#L111-L114) allows empty strings and path separators (`../../evil.exe`) straight into `Content-Disposition` via Nodemailer.

### GraphQL, MCP, Typed Client & OpenAPI
- **M15 — GraphQL lacks a default total-field / alias / DAG fragment amplification limit when `cost` is off:** [src/graphql/limits.ts](src/graphql/limits.ts#L25-L97) only bounds depth (8), root fields (10), and tokens (2,000); nested alias bombs or 6–7 non-cyclic DAG fragments pass defaults and amplify field executions exponentially.
- **M16 — GraphQL `endpointOf()` fails when `path: '/' | ''` is combined with an app `prefix`:** [src/graphql/page.ts](src/graphql/page.ts#L206-L214) checks `mount.path.endsWith('/')`, which is `false` for `'/api'`, falling back to `'/'` for GraphiQL and field-guard `ExecutionContext.route.path`.
- **M17 — `mcp()` mounts directly on `app.hono`, bypassing global `guards` and `requireGuards: true`:** [src/mcp/index.ts](src/mcp/index.ts#L183-L228) exposes unauthenticated `initialize`, `tools/list`, `resources/list`, and `prompts/list` discovery even when `requireGuards: true` is set.
- **M18 — `createGraphqlClient` `variablesOf()` options-confusion guard misses `headers`:** [src/client/graphql.ts](src/client/graphql.ts#L911-L931) only checks `fetch` and `signal`; passing `{ headers: { Authorization: 'Bearer ...' } }` as the 2nd arg to `gql.send(doc, options)` sends the secret token inside GraphQL `variables` (where server/APM logs may record it) instead of HTTP headers.
- **M19 — Omitting an earlier optional path param while supplying a later one shifts params silently (MCP & Client):** [src/mcp/operation.ts](src/mcp/operation.ts#L250-L264) and [src/client/index.ts](src/client/index.ts#L207-L236) drop `:a?` and produce `/items/42`, binding `42` to `a` instead of `b`.
- **M20 — OpenAPI `@ApiSecurity()` ignored without Hino guards, plus 5 schema/path bugs:** [src/openapi/index.ts](src/openapi/index.ts#L472-L477) drops `@ApiSecurity()` when `route.guards.length === 0` (e.g., Hono middleware auth). Also: `$ref` sub-pointers (`#/$defs/User/properties/x`, [L336-L338](src/openapi/index.ts#L336-L338)), literal `:` in paths (`/items:batchGet`, [L187-L201](src/openapi/index.ts#L187-L201)), invalid duplicate paths from `withoutOptional()` ([L396-L409](src/openapi/index.ts#L396-L409)), `allOf` file fields ([L257-L262](src/openapi/index.ts#L257-L262)), and multi-version path overwrites ([L563-L568](src/openapi/index.ts#L563-L568)).

### Data, Persistence & Distributed Primitives
- **M21 — Drizzle `isTimestamp()` / `fitsColumn()` validation gaps cause unhandled 500s on PostgreSQL:** [src/drizzle/core.ts](src/drizzle/core.ts#L277-L322), [L987](src/drizzle/core.ts#L987) accepts out-of-range timezone offsets (`+99:99`), years `< 4713 BC` (`10000 BC`), fractional seconds on `24:00:00.5`, leap second `:60`, and `null` for non-date `object` columns — failing inside the SQL `::timestamp` cast (bypassing `inParameter()` in `databaseErrors()`) with HTTP 500 instead of 400 `InvalidCursorError`.
- **M22 — Signed cursor ignores trailing dot segments and omits `direction` from HMAC scope:** [src/drizzle/core.ts](src/drizzle/core.ts#L253-L259), [L970](src/drizzle/core.ts#L970) accepts `<payload>.<mac>.<extra>` and lets an `asc` signed cursor be replayed on a `desc` query.
- **M23 — Drizzle `paginate()` / `paginateByOffset()` accept prototype properties in `orderBy`:** [src/drizzle/core.ts](src/drizzle/core.ts#L948), [L1020](src/drizzle/core.ts#L1020) check `!columns[order]` instead of `Object.hasOwn(columns, order) && typeof columns[order]?.name === 'string'`, letting `toString`/`constructor`/`getSQL` pass validation.
- **M24 — Outbox `flush()` swallows `claim()` DB errors, and `Relay.stop()` leaks poll timer / concurrent settle:** [src/outbox/relay.ts](src/outbox/relay.ts#L207-L229) resolves `flush()` cleanly on `claim()` errors (masking outages in Workers Cron); [L155-L181](src/outbox/relay.ts#L155-L181) `stop()` never sets `#closing = true` or clears `#timer` if called without `drain()`.
- **M25 — `idempotency` `memoryStore().claim()` rejects same-owner renewals when full & `cache` `memoryStore()` leaks `claims` Set:** [src/idempotency/store.ts](src/idempotency/store.ts#L101-L112) fails zero-byte renewals when `used >= maxSize`; [src/cache/store.ts](src/cache/store.ts#L50), [L88-L96](src/cache/store.ts#L88-L96) has no TTL/cap on `claims`, leaking permanently if `fill()` never runs.
- **M26 — Resilience / Loader / Backoff / Clock bugs:**
  - [src/loader/index.ts](src/loader/index.ts#L148-L175): per-key `Error` values returned in a batch `Map` stay permanently cached in `#reads` (inconsistent with `#fail()`), and fractional `maxBatch` (e.g. `2.5`) is not rejected.
  - [src/cache/cache.ts](src/cache/cache.ts#L259-L286) & [src/rate-limit/limiter.ts](src/rate-limit/limiter.ts#L354-L386): both use wall-clock `Date.now()` for `#restsUntil` (NTP backward jumps pin the rest window open), and `Cache` only trips `#restsUntil` on timeouts, not immediate Redis connection failures.
  - [src/store-call.ts](src/store-call.ts#L44): `StoreGate` creates `Circuit` with `forgetsOld = false`, so a pre-outage in-flight call finishing with a non-`LateError` rejection closes a freshly opened circuit.
  - [src/queue/index.ts](src/queue/index.ts#L646) & [src/resilience/repeat.ts](src/resilience/repeat.ts#L42-L44): uncapped `2 ** (attempt - 1)` overflows to `Infinity` (infinite 24.8-day timer loop in `MemoryQueueAdapter`) and `0 * Infinity = NaN` in `repeat()` (bypassing `total` budget check).

---

## 3. Low-Severity Bugs & Edge Cases

| Subsystem | File | Issue & Quick Fix |
| --- | --- | --- |
| Logger | [src/logger.ts](src/logger.ts#L295-L305) | `ConsoleLogger.#write` catch fallback bypasses URL credential redaction (`IN_URL`) and truncation; route through `plain()`. |
| Logger | [src/logger.ts](src/logger.ts#L360-L396) | `SourcedLogger.child()` lets `plugin.logFields()` overwrite explicit child fields; merge `{ ...sources, ...child, ...line }`. |
| Exceptions | [src/http/exceptions.ts](src/http/exceptions.ts#L279) | `resolveError` can pass `undefined` as log message when `forLog(HttpException)` returns the unreadable-error string; add `\|\| titleFor(error.status)`. |
| Views / App | [src/app.ts](src/app.ts#L965-L975) | `answering(c)` skips mounted JSON routers/plain routes and matches catch-all `@Render()` routes behind them, returning HTML errors for API routes. |
| Router | [src/http/router.ts](src/http/router.ts#L679-L688), [L1019-L1040](src/http/router.ts#L1019-L1040) | Media-type version parser is case-sensitive and doesn't strip RFC 9110 quotes (`v="2"`); `through()` skips `checkResponse` on `reply(200, null)` / `reply(200)` even for non-nullable schemas. |
| Node / Config | [src/node/index.ts](src/node/index.ts#L81-L84), [src/node/sockets.ts](src/node/sockets.ts#L69-L103), [src/config.ts](src/config.ts#L48-L49) | `gracefulShutdown` skips `checkTime()` validation; `websocket()` leaks `opening.abandoned()` on upgrade throw and omits `readyState === 1` + callback in `ws.send()`; `parseConfig` freezes shallowly. |
| Cloudflare | [src/cloudflare/socket-object.ts](src/cloudflare/socket-object.ts#L173), [src/cloudflare/cron.ts](src/cloudflare/cron.ts#L70-L79) | `Sec-WebSocket-Protocol` only checks first element (unlike Node's `.has()`); `cron.ts:normal()` doesn't strip leading zeros (`05` vs `5`). |
| Auth | [src/auth/jwt.ts](src/auth/jwt.ts#L225-L230), [src/brace-auth/index.ts](src/brace-auth/index.ts#L190-L204), [L303-L317](src/brace-auth/index.ts#L303-L317) | JWKS only tries the first key matching `kid`; `braceAuth` leaves stale `API_KEY`/`OWN`/`BY_KEY` on mid-stream revocation and drops headers other than `Retry-After` in `asProblems`. |
| WebSockets | [src/ws/hub.ts](src/ws/hub.ts#L218-L219) | `#disconnected` grows unboundedly if `#upgrading.size` never hits `0` under steady traffic; prune entries with `seq <= minSince`. |
| Webhooks / Mail / Storage | [src/webhooks/index.ts](src/webhooks/index.ts#L504-L554), [src/mail/smtp.ts](src/mail/smtp.ts#L138-L144), [src/storage/memory.ts](src/storage/memory.ts#L4-L28) | Standard/Svix `webhook-id` permits `.` delimiter shift; `idIn()` lacks `!Array.isArray && Object.hasOwn`; `smtp()` vacuous `.every()` on `rejectedErrors: []`; `memoryStorage()` skips `checkKey()`. |
| GraphQL | [src/graphql/page.ts](src/graphql/page.ts#L248), [src/graphql/subscriptions.ts](src/graphql/subscriptions.ts#L187-L189), [L295-L302](src/graphql/subscriptions.ts#L295-L302) | GraphiQL omits `X-Frame-Options`/`frame-ancestors`/`Cache-Control: no-store`; `Place.opened()` sets `maxAge` timer on already-aborted stream; `OpenStreams.leave()` doesn't reset `#connected`. |
| MCP | [src/mcp/index.ts](src/mcp/index.ts#L199-L228), [src/mcp/operation.ts](src/mcp/operation.ts#L144-L188), [L242-L244](src/mcp/operation.ts#L242-L244), [src/mcp/resources.ts](src/mcp/resources.ts#L98-L100) | `allowedHosts` is case-sensitive; non-POST/GET/DELETE returns 404 instead of 405; `@Tool`/`@Prompt` omit `/`, `\`, `\0` param checks enforced by `@Resource`; schema merge drops `additionalProperties`/`allOf`/`oneOf`/`anyOf`/`definitions`; `compileTemplate` uses `*` and breaks on literal delimiters inside values. |
| Client | [src/client/socket.ts](src/client/socket.ts#L62-L198), [src/client/manifest.ts](src/client/manifest.ts#L44), [src/client/document.ts](src/client/document.ts#L106) | `openSocket()` leaks empty listener `Set`s, skips `current.close()` on late `onopen`, and silently drops non-`Authorization` headers; `createClientManifest()` uses prototype-unsafe `routes[handlerName]`; `definitionsIn()` depth can underflow below `0`. |
| i18n | [src/i18n/index.ts](src/i18n/index.ts#L86-L180), [L342-L347](src/i18n/index.ts#L342-L347) | `defineMessages()` silently overwrites `source` if repeated in `translations`; `check()` skips type check on non-`other` plural forms; Zod localizer re-runs `safeParseAsync()` on *any* sync throw; `Accept-Language` rejects `de_AT`; `translator.date()` allocates a new `Intl.DateTimeFormat` every call. |
| Data / Dist | [src/drizzle/sqlite.ts](src/drizzle/sqlite.ts#L257), [src/drizzle/gate.ts](src/drizzle/gate.ts#L177-L224), [src/lock/store.ts](src/lock/store.ts#L36-L75), [src/lock/index.ts](src/lock/index.ts#L367), [src/otel/index.ts](src/otel/index.ts#L191-L195), [src/otel/index.ts](src/otel/index.ts#L358-L360), [src/events/index.ts](src/events/index.ts#L141), [src/resilience/repeat.ts](src/resilience/repeat.ts#L16-L28), [src/tasks/index.ts](src/tasks/index.ts#L274-L441) | Global SQLite `tables` Set leaks/collides across DBs; `Gate.#enter()` post-wake `close()` race; `lock` `memoryStore()` never sweeps expired locks and Lua omits `redis.replicate_commands()` for Redis 5/6; `locks()` & `otel()` mutate shared closure state across multi-app reuse; `otel()` skips `setOperation()` on outer-span rejections; `redisTransport().publish()` has no timeout; `repeat.ts` `sleep()` ignores already-aborted `AbortSignal`; `tasks` `running--` outside `finally` and REPL abort listener leak. |

---

## 4. Documentation, Starter, Scripts & Packaging Findings

### D1. `scripts/check-guides.mjs` silently ignores broken `hinojs/*` imports (Medium — Bug)
- **Where:** [scripts/check-guides.mjs](scripts/check-guides.mjs#L228)
- **Problem:** `if (code === 2307 && !/Cannot find module 'h[io]no[/']/.test(message)) continue` predates the `hino` → `hinojs` rename. `'h[io]no[/']` returns `false` for `'hinojs'` and `'hinojs/bad'`, silently skipping every broken `hinojs/*` import across all 65 guides.
- **Fix:** Update regex to `/Cannot find module '(?:hinojs|hono)[/']/` and verify `pnpm check:guides` passes.

### D2. Stale root audits, conflicting review, and internal AI builder prompts in repo root (Medium — Docs / Hygiene)
- **Where:** [AUDIT-0.41.0.md](AUDIT-0.41.0.md), [AUDIT.md](AUDIT.md), [REVIEW.md](REVIEW.md), [docs-design-graphql.md](docs-design-graphql.md), [docs-design-graphql-fields.md](docs-design-graphql-fields.md), [docs-design-graphql-subscriptions.md](docs-design-graphql-subscriptions.md), [docs-design-graphql-client.md](docs-design-graphql-client.md)
- **Problem:**
  - `AUDIT-0.41.0.md` sits in the repo root listing "2 Critical, 23 High" vulnerabilities with no resolution banner pointing to `0.42.0`–`0.45.0`.
  - `REVIEW.md` (`0.23.0`) still calls Hino "Node-only" and "unpublished" without JWKS/WebSockets/OTel/SQLite.
  - Four `docs-design-graphql*.md` files (~158 KB) are internal AI builder prompts containing local Windows paths (`D:\work\hino\...`) and worktree names (`m45-gql`).
  - [SECURITY.md](SECURITY.md#L31-L35) stops its "Past reviews" list at `0.23.1`, omitting `0.37.1` and `0.42.0`–`0.45.0`.
- **Fix:** Archive or remove historical audits/builder design prompts from root (adding resolution banners if kept) and update [SECURITY.md](SECURITY.md).

### D3. Guide & generated-output inaccuracies (Medium — Docs)
- **Website benchmark mismatch:** [scripts/website.mjs](scripts/website.mjs#L338) claims *"91% of its speed or more"*, contradicting [README.md](README.md#L171-L172) and [docs/performance.md](docs/performance.md#L13-L14) (`90.7%` bare GET, `84.5%` validated POST, `106.7%` guarded GET).
- **Broken blurbs in `llms.txt` and website meta descriptions:** [scripts/llms.mjs](scripts/llms.mjs#L39-L44) and [scripts/website.mjs](scripts/website.mjs#L131-L139) pull the first non-heading paragraph, turning [docs/llms.txt](docs/llms.txt#L26) for `errors.md` into *"This page is about API routes. An error on a page, a route with `@Render()`, is shown as a page: see Views."* (and ending `plugins.md`, `better-auth.md`, and `locks.md` with dangling colons `:`).
- **Undocumented public APIs:** [docs/plugins.md](docs/plugins.md#L38-L53) omits `startOnDemand` and `mount` from the `Plugin` table and never documents exported metadata helpers (`getClassMeta`, `getMemberMeta`, `setClassMeta`, `updateClassMeta`, `updateMemberMeta`); [docs/configuration.md](docs/configuration.md) omits `ConfigError`.
- **Missing subpath index for agents:** 23 of 42 subpath exports never appear in [docs/llms.txt](docs/llms.txt) and 10 key subpaths are absent from [docs/for-agents.md](docs/for-agents.md).
- **Unit inconsistencies:** [docs/mcp.md](docs/mcp.md#L201), [docs/better-auth.md](docs/better-auth.md#L107), and [docs/brace-auth.md](docs/brace-auth.md#L122) say `1 MB` / `100 kB` where code enforces `1 MiB` / `100 KiB`.

### D4. Packaging, Starter (`create-hinojs`), and Tooling Gaps (Medium / Low — CI-Build)
- **`peerDependencies` bounds & consistency ([package.json](package.json#L242-L261)):** 13 of 19 peers have unbounded `>=` ranges (no upper major bound); `@hono/node-server: ">=1.13.0"` conflicts with `hono: "^5.0.0"` and WebSockets (`>=2.1.13`); `@libsql/client` is listed as an optional peer while duck-typed `brace-auth` and `ioredis` are not; `@hono/graphql-server` is a `devDependency` used only in one 10-line comparison snippet in [docs/graphql.md](docs/graphql.md#L1244-L1260).
- **`sideEffects` omission ([package.json](package.json#L27-L29)):** [src/auth/index.ts](src/auth/index.ts#L188) and [src/brace-auth/index.ts](src/brace-auth/index.ts#L265) run top-level `READS_NO_ROLES.add(...)` side effects outside `./dist/polyfill.js`. Replace with a static symbol property on `SignedIn`/`TwoFactorReady` to stay genuinely side-effect-free.
- **`check-pack.mjs` & config exclusions:** [scripts/check-pack.mjs](scripts/check-pack.mjs#L17-L54) never validates `packages/create-hinojs` and uses `indexOf('\n{')` instead of `lastIndexOf('\n{')`; [biome.json](biome.json#L3-L22) excludes `scripts/**`; [tsconfig.json](tsconfig.json#L31-L39) excludes `vitest.workers.config.ts`; `.github/workflows/ci.yml` lacks `concurrency` cancellation and `drizzle-kit check` for `integrations/store-api`.
- **Starter (`packages/create-hinojs`):** [template/src/main.ts](packages/create-hinojs/template/src/main.ts#L5) passes `NaN` on `PORT=abc` (`0` on `PORT=" "`); [template/tsconfig.json](packages/create-hinojs/template/tsconfig.json) omits `"isolatedModules": true` (risking `tsx`/`esbuild` runtime surprises); [template/pnpm-workspace.yaml](packages/create-hinojs/template/pnpm-workspace.yaml) is written unconditionally even for npm/yarn/bun or inside an existing pnpm monorepo; [index.js](packages/create-hinojs/index.js#L15-L84) omits npm 214-char/reserved-name checks and `cd --` for leading `-` directory names.
- **Published package weight (~7.75 MB unpacked):** `docs/llms-full.txt` (1.47 MB) duplicates `docs/*.md` and `examples/` already inside the tarball, and `inlineSources: true` in [tsconfig.build.json](tsconfig.build.json#L9) adds 2.39 MB of `.js.map` files.

---

## 5. Missing Capabilities & Strategic Pre-1.0 Improvements

1. **Unified guard & `requireGuards` model across plugins:** Currently `graphql()` uses `Plugin.mount` (honoring global `guards` and `requireGuards`), while `openapi()` and `mcp()` register directly on `app.hono` and bypass both. Bringing `openapi()` and `mcp()` under the same `guards`/`public`/`requireGuards` contract closes a major expectation gap.
2. **Consolidated `docs/security.md` threat model & production checklist:** Security requirements are currently scattered across 15+ guides. A single checklist covering `requireGuards`, `guardUnknownPaths`, `trustProxy`, CSRF with cookie auth, `bodyLimit` boundaries, Redis `noeviction`/ACLs, Hyperdrive cache disabling, S3 `BucketOwnerEnforced`, and GraphQL/OpenAPI/MCP exposure would be high-value for production adopters.
3. **Default GraphQL expanded-field / alias cap:** Even when `cost` is left unconfigured, a lightweight default `maxFields` / `maxAliases` rule would protect against nested alias bombs and DAG fragment amplification out of the box.
4. **S3 presigned POST policies (or explicit signed header constraints):** Presigned PUT URLs cannot prevent clients from attaching `Content-Encoding` or ACL headers without bucket policies; supporting presigned POST policies (or documenting required bucket policies prominently in [docs/storage.md](docs/storage.md)) closes `M12`.
5. **Isolated service unit-test helper in `hinojs/testing`:** A lightweight `createTestContainer()` (resolving one `@Injectable()` with overrides without booting an HTTP `App`) would make unit-testing field-`inject()` services faster and more ergonomic.
6. **Pre-1.0 package boundary review:** Maintaining 42 subpath exports and 19 optional peer dependencies in a single `hinojs` package creates semver coupling whenever an upstream integration (`drizzle-orm` 1.0 RC, `better-auth`, `@modelcontextprotocol/sdk`, `bullmq`) makes a breaking change. Deciding before 1.0 which adapters remain bundled vs. thin sibling packages (`@hinojs/*`) will save major-version churn later.

---

### Suggested Fix Priority
1. **Immediate (Security / Crash):** H1 (GraphQL `guardField` `onRenew`), H2 (GraphQL `__schema`/`__type` limits), H3 (distributed rate-limit refusal `peek`), H4 (mount wildcard bypass & guard bleed), H5 (missing `Content-Type` CSRF), H7 (`ownAnswer` `forgetBody` resurrection), H8/H9 (WS unhandled rejection & pending signOut flush), H10 (`openapi` prod/guard gates), H11 (`publish.yml` & `audit.yml`).
2. **Next (Correctness & Hardening):** H6 (`bodyLimit` gaps), M1–M6 (core/Cloudflare), M7–M14 (auth/storage/uploads/views/mail), M15–M26 (GraphQL/MCP/client/OpenAPI/Drizzle/Outbox/resilience), D1 (`check-guides.mjs` regex).
3. **Polish & Docs:** Low-severity items, D2–D4 (root cleanup, `SECURITY.md`, `llms.txt`/`website.mjs`, starter template, `peerDependencies`/`sideEffects`), and `docs/security.md`.
