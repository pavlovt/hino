# Hino Project Audit Report

> **Answered** by 0.23.1 and 0.24.0, before the work had milestones: see `CHANGELOG.md`, and
> "Open items from finished milestones" in `PLAN.md` for what was left alone. It describes 0.23.0.

- **Audited version:** `hino` `0.23.0` (commit `c26a200`, 2026-12-23)
- **Scope:** All 38 source files in `src/`, starter package `packages/create-hino/`, scripts in `scripts/`, build/test/CI configs (`package.json`, `tsconfig.json`, `tsconfig.build.json`, `biome.json`, `vitest.config.ts`, `.github/workflows/ci.yml`), plus live execution of `pnpm lint`, `pnpm typecheck`, `pnpm test`, and targeted runtime verification against `dist/`.
- **Methodology:** Static code review across every module followed by empirical reproduction scripts run directly against the compiled build (`dist/`) and PGlite in-memory PostgreSQL.

## Executive Summary

Hino `0.23.0` has a notably strong architecture: zero-magic TC39 decorators, single-closure request paths on top of Hono 5, clear error messages designed to catch NestJS habits early, clean separation of optional plugins, and disciplined testing. Prior hardening passes (`0.21.1`, `0.21.2`, `0.22.0`) already closed several classes of issues (such as `__proto__` query handling, health error message redaction, `.`/`..` path checks, and duplicate route name detection).

Even so, this audit identified **5 high-severity security and data-integrity issues**, **14 medium-severity bugs and reliability issues**, **12 low-severity edge cases and tooling defects**, and **7 concrete missing features / pre-1.0 improvements** (plus a prioritized remediation roadmap).

| Severity | Count | Primary Areas |
| --- | ---: | --- |
| High (Security / Data Loss) | 5 | `hino/mcp`, `hino/client`, `hino/drizzle`, `hino/queue` |
| Medium (Bugs / Security / Reliability) | 14 | `src/http/*`, `hino/better-auth`, `src/di`, `hino/drizzle`, `hino/openapi`, `src/logger.ts`, `hino/events`, `hino/schedule`, `hino/queue`, `src/app.ts` |
| Low (Edge Cases / Tooling / Packaging) | 12 | `hino/auth`, `hino/drizzle`, `src/http/*`, `hino/mcp`, `hino/client`, `hino/better-auth`, `src/app.ts`, `hino/vite`, tests, scripts, `biome.json`, `package.json` |
| Missing Features / Improvements | 7 | Auth (JWKS, CSRF), Client/OpenAPI (multipart, versioning), Drizzle (constraint codes, signed cursors), Observability, Release hygiene |

---

## Live Checks Executed

During this audit, the following repository checks were executed on Windows (Node `v26.15.1`, `pnpm.cmd`):

| Command | Result | Notes |
| --- | --- | --- |
| `pnpm.cmd lint` | Passed (exit `0`) | 207 files checked in 146ms. Emits 1 deprecation info on `biome.json:21` (`linter.rules.recommended`). |
| `pnpm.cmd typecheck` | Passed (exit `0`) | `tsc --noEmit` completed with no errors. |
| `pnpm.cmd test` | 58/60 active passed, 2 failed, 3 skipped | Full suite took 72.87s (`454 passed`, `10 skipped`, `2 failed`). Both failed tests passed when re-run in isolation (`test/node/listen.test.ts` race condition and `scripts/check-guides.mjs` Windows `EPERM` cleanup failure; see L9 and L10). |
| `node scripts/check-guides.mjs` (re-run) | Passed (exit `0`) | `check-guides: 185 blocks compile, 20 skipped (no-check).` |
| `pnpm.cmd exec vitest run test/docs.test.ts test/node/listen.test.ts` | Passed (exit `0`) | Both files passed (`8/8` tests) in 9.66s. |

---

## Section 1: High-Severity Security & Data-Integrity Findings

### S1 — [High / Security — Allowlist Escape] `hino/mcp`: Omitting a required path parameter routes `tool.execute()` to a non-`@Tool()` route

- **Location:** [src/mcp/index.ts](file:///d:/work/hino/src/mcp/index.ts#L286-L306)
- **Mechanics:** `tools().execute()` checks for `.` and `..`, but when substituting path parameters using `/\/:([\w-]+)(?:\{[^/]*\})?(\?)?/g`, any `undefined` or `null` value is replaced with `''` regardless of whether the parameter is optional (`?`). For a `@Tool()` route `GET /orgs/:org/members`, calling `execute({})` strips `/:org` and dispatches `app.fetch` to `GET /orgs/members`, invoking a completely different, non-`@Tool()` route. Passing `{ org: '' }` yields `/orgs//members`. Additionally, the dot-segment guard uses strict equality (`value === '.' || value === '..'`) rather than inspecting `String(value)`.
- **Empirical Verification:** Executed against `dist/mcp/index.js` with a `@Tool()` route at `GET /orgs/:org/members` and a non-tool route at `GET /orgs/members`:
  - `orgTool.execute({})` returned `{ status: 200, isError: false, data: { route: 'NON-TOOL-SECRET' } }`.
  - `orgTool.execute({ org: '' })` returned `404` for `GET /orgs//members`.
- **Impact:** An AI agent or caller invoking an exposed MCP tool can omit a required path parameter (or pass a non-string/coercible value) to bypass the `@Tool()` allowlist and hit unexposed routes sharing the collapsed path.
- **Remediation:**
  1. Reuse the `optional` flag already captured in `inPath` (lines 223–235).
  2. Before building the URL, reject `undefined`, `null`, or `''` for any required path parameter with a `400` problem `ToolResult`.
  3. Normalize each path argument with `String(value)` when rejecting `.`, `..`, or unexpected `/` segments.

### S2 — [High / Security — SSRF & Header Exfiltration] `hino/client`: Wildcard path parameters allow protocol-relative URLs (`//host/...`)

- **Location:** [src/client/index.ts](file:///d:/work/hino/src/client/index.ts#L158-L179), [L249](file:///d:/work/hino/src/client/index.ts#L249), [L283-L286](file:///d:/work/hino/src/client/index.ts#L283-L286)
- **Mechanics:** When `createClient` uses the default empty `baseUrl` (`''`, intended for browser same-origin relative URLs) and invokes a wildcard route such as `/*`, passing `{ path: '/evil.com/steal' }` splits to `['', 'evil.com', 'steal']`, bypasses the `.` / `..` check, joins back to `'/evil.com/steal'`, and produces the request URL `'//evil.com/steal'`. Similarly, passing `''` for a required `:id` parameter produces double slashes (e.g. `/users//posts`).
- **Empirical Verification:** Executed against `dist/client/index.js` with route `path: '/*'` and default `baseUrl`:
  - `client.files.get({ params: { path: '/evil.com/steal' } })` passed URL `//evil.com/steal` to `fetch`.
- **Impact:** In browsers and standards-compliant `fetch` implementations, `//evil.com/steal` is interpreted as a protocol-relative cross-origin URL. Default headers configured on `createClient` (such as `Authorization: Bearer ...`) can be exfiltrated to an attacker-controlled host if user input reaches a wildcard parameter.
- **Remediation:**
  1. Reject leading slashes and empty segments (`''`) in wildcard `*` parameters (and reject `''` for required `:param` values).
  2. Assert before calling `send()` that when `base === ''`, the constructed path starts with a single `/` and never with `//`.

### S3 — [High / Data Loss] `hino/drizzle`: `deleteMany()` and `updateMany()` accept empty nested filter objects and mutate every row in the table

- **Location:** [src/drizzle/index.ts](file:///d:/work/hino/src/drizzle/index.ts#L344-L352), [L662-L695](file:///d:/work/hino/src/drizzle/index.ts#L662-L695)
- **Mechanics:** `#matching()` guards against accidental full-table writes by rejecting `{}`, `null`, and filters containing `undefined` (via `hasUndefined()`). However, nested empty plain objects such as `{ tag: {} }` or `{ NOT: {} }` pass both `Object.keys(where).length > 0` and `hasUndefined(where)`. Drizzle's relational query builder drops empty operator objects, resulting in a query with no `WHERE` clause.
- **Empirical Verification:** Executed against `dist/drizzle/index.js` on PGlite with 2 seeded rows:
  - `repo.deleteMany({ AND: [] })` and `repo.deleteMany({ OR: [] })` threw Drizzle's empty-array error.
  - `repo.deleteMany({ tag: {} })` silently deleted **2 / 2 rows**.
  - `repo.deleteMany({ NOT: {} })` silently deleted **2 / 2 rows**.
- **Impact:** Dynamic filter objects constructed from optional user/query inputs (e.g. `{ status: { ...(s ? { eq: s } : {}) } }`) can silently wipe or overwrite every row in a table instead of throwing a guard error.
- **Remediation:** Extend the recursive filter validation in `#matching()` to reject any empty plain object `{}` anywhere inside `where` (and explicitly reject empty `AND`/`OR` arrays with a clear `hino:` error before reaching Drizzle). As defense-in-depth, verify the compiled `found.getSQL()` query contains a `WHERE` clause.

### S4 — [High / Security — DoS] `hino/mcp`: `/mcp` endpoint has no request body size limit

- **Location:** [src/mcp/index.ts](file:///d:/work/hino/src/mcp/index.ts#L388-L439) (compare with [src/better-auth/index.ts](file:///d:/work/hino/src/better-auth/index.ts#L131-L138))
- **Mechanics:** `betterAuthPlugin()` applies a default 1 MB `bodyLimit` because better-auth's handler reads request bodies without enforcing a limit of its own. In contrast, `mcp()` mounts `POST /mcp` directly on `app.hono` with no `bodyLimit` and does not inherit `createApp({ bodyLimit })`.
- **Impact:** Unauthenticated or authenticated clients can send arbitrarily large JSON-RPC payloads to `POST /mcp`, which `WebStandardStreamableHTTPServerTransport` buffers into memory, creating a memory-exhaustion DoS vector.
- **Remediation:**
  1. Add `bodyLimit?: number | false` to `McpOptions` (defaulting to `1024 * 1024` or inheriting `app`'s configured limit) and apply Hono's `bodyLimit` middleware before `transport.handleRequest()`, returning a `413` JSON-RPC error response.
  2. Strengthen documentation in `docs/mcp.md` advising operators to configure `allowedOrigins` / `allowedHosts` whenever `/mcp` can be reached from browsers (DNS rebinding protection per the MCP Streamable HTTP specification).

### S5 — [High / Data Loss — Queue Bug] `hino/queue`: `MemoryQueueAdapter` shares job IDs across all queues and collides with auto-generated IDs

- **Location:** [src/queue/index.ts](file:///d:/work/hino/src/queue/index.ts#L318-L339), [L401](file:///d:/work/hino/src/queue/index.ts#L401), [L407](file:///d:/work/hino/src/queue/index.ts#L407)
- **Mechanics:** `MemoryQueueAdapter` tracks active job IDs in a single `#ids = new Set<string>()` shared across all queues and keyed solely by raw `id`. Two distinct bugs arise:
  1. Cross-queue collision: adding `{ id: '1' }` to `q1` and `{ id: '1' }` to `q2` silently drops `q2`'s job — diverging from `bullmq()`, where job IDs are scoped per queue.
  2. Auto-ID collision: adding a job with explicit `{ id: '1' }` while `#next` is `1`, followed by adding an un-keyed job, assigns auto-ID `'1'`, matches `#ids.has('1')`, and **silently drops the new job**.
- **Empirical Verification:** Executed against `dist/queue/index.js`:
  - Added `q1: 'first'` (`id: '1', delay: 50`), `q1: 'auto-id-dropped'` (no `id`), and `q2: 'other-queue-dropped'` (`id: '1'`).
  - Only `['q1:first']` ran; both subsequent jobs were silently discarded.
- **Impact:** Silent job loss in development, single-process apps, and tests that use custom numeric IDs alongside auto-ID jobs or reuse IDs across different queues.
- **Remediation:** Scope active IDs per queue (e.g. an `ids: Set<string>` field inside `MemoryQueue`), and loop auto-ID generation (`while (state.ids.has(candidate))`) or prefix auto-generated IDs so they cannot collide with user-supplied IDs.

---

## Section 2: Medium-Severity Bugs, Security Weaknesses & Reliability Issues

### M1 — [Security / HTTP] `src/http/schema.ts`: `Content-Type` regexes use `\b`, allowing malformed subtypes to bypass `415`

- **Location:** [src/http/schema.ts](file:///d:/work/hino/src/http/schema.ts#L177-L179), [L181-L197](file:///d:/work/hino/src/http/schema.ts#L181-L197)
- **Mechanics:** `JSON_TYPE = /^application\/(?:[\w.-]+\+)?json\b/i` and `FORM = /^(?:multipart\/form-data|application\/x-www-form-urlencoded)\b/i` rely on word boundary `\b`, which matches before `-` or `/` (non-word characters).
- **Empirical Verification:**
  - `POST` with `Content-Type: application/json-evil` and JSON body bypassed `415` and returned `500` (because the route's `responses` schema didn't cover the returned shape; it was parsed as JSON instead of rejected with `415`).
  - `POST` with `Content-Type: application/x-www-form-urlencoded-evil` bypassed `415` and returned `400`.
- **Remediation:** Replace `\b` with `(?:\s*;|$)` in both `FORM` and `JSON_TYPE`.

### M2 — [Security / HTTP] `src/http/exceptions.ts` & `src/http/view.ts`: Problem extensions overwrite `status`, and `Content-Type` headers can be duplicated

- **Location:** [src/http/exceptions.ts](file:///d:/work/hino/src/http/exceptions.ts#L88-L92), [L139-L144](file:///d:/work/hino/src/http/exceptions.ts#L139-L144), [src/http/view.ts](file:///d:/work/hino/src/http/view.ts#L115)
- **Mechanics:**
  1. `HttpException.getResponse()` calls `Object.assign(problem, this.extensions)`, allowing caller-supplied extension keys named `status`, `type`, or `title` to overwrite core RFC 9457 fields — and because `problemResponse()` reads `problem.status`, an extension `{ status: 200 }` changes the actual HTTP response status.
  2. `problemResponse()` and `renderErrorView()` merge headers via `{ ...headers, 'content-type': '...' }`. When `headers` contains capitalized `'Content-Type'`, JS object spread preserves both keys and `Response` joins them into a single malformed header.
- **Empirical Verification:**
  - `new BadRequestException({ status: 200, detail: 'hi' }).getResponse()` returned `{ type: 'about:blank', title: 'Bad Request', status: 200, detail: 'hi' }`.
  - Throwing `new BadRequestException('bad', { headers: { 'Content-Type': 'text/plain' } })` returned header `content-type: text/plain, application/problem+json`.
- **Remediation:**
  1. Spread `this.extensions` *before* assigning core fields: `{ ...this.extensions, type: this.type, title: titleFor(this.status), status: this.status, ...(this.detail !== undefined ? { detail: this.detail } : {}) }`.
  2. Build headers with `const merged = new Headers(headers); merged.set('content-type', ...)` in both `problemResponse()` and `renderErrorView()`.

### M3 — [Security / Information Disclosure] `src/better-auth/index.ts`: `mapError` exposes `5xx` `APIError` messages to clients

- **Location:** [src/better-auth/index.ts](file:///d:/work/hino/src/better-auth/index.ts#L143-L147)
- **Mechanics:** `mapError()` converts every better-auth `APIError` with `statusCode >= 400` into `new HttpException({ detail: error.message, ...(code ? { code } : {}) }, error.statusCode)`. Unlike Hino's core `resolveError()` (which strips internal details from unhandled `500` errors), this exposes raw `5xx` error messages directly to clients.
- **Remediation:** For `error.statusCode >= 500`, omit `detail` (or return `undefined` when `error.statusCode === 500` so `resolveError()` logs the error and emits a generic `500` problem document).

### M4 — [Bug / Auth] `src/better-auth/index.ts`: Renewed session `Set-Cookie` headers are dropped on raw `Response` and `HttpException` responses

- **Location:** [src/better-auth/index.ts](file:///d:/work/hino/src/better-auth/index.ts#L108) (interacting with [src/http/router.ts](file:///d:/work/hino/src/http/router.ts#L353), [src/http/view.ts](file:///d:/work/hino/src/http/view.ts#L81), [src/http/exceptions.ts](file:///d:/work/hino/src/http/exceptions.ts#L139-L144))
- **Mechanics:** When better-auth extends a session or refreshes its cookie cache during `getSession()`, the plugin calls `c.header('set-cookie', cookie, { append: true })`. Hono only merges headers recorded on `c` when creating a response via `c.json()` / `c.text()` / `c.html()`. Raw `Response` returns and `problemResponse()` (e.g. `403` from `RolesGuard`, or any thrown `HttpException`) discard those headers.
- **Empirical Verification:** Executed against `dist/better-auth/index.js` with a fake `getSession()` returning `Set-Cookie: session=renewed; Path=/; HttpOnly`:
  - Route returning `new Response('raw')`: `set-cookie` was `null`.
  - Route throwing `new BadRequestException('nope')`: `set-cookie` was `null`.
- **Remediation:** Store renewed cookies on a context variable (or `c.res`) and append them via a `betterAuthPlugin` middleware after `await next()` (cloning `c.res` if headers are immutable), so cookies survive raw `Response` returns and error responses alike.

### M5 — [Bug / Reliability — SSE Shutdown] `src/http/sse.ts`: Unbounded first write and pre-first-event registration gap

- **Location:** [src/http/sse.ts](file:///d:/work/hino/src/http/sse.ts#L70-L75), [L180-L214](file:///d:/work/hino/src/http/sse.ts#L180-L214), [L231](file:///d:/work/hino/src/http/sse.ts#L231)
- **Mechanics:**
  1. Line 231 calls `if (opening) await stream.writeSSE(opening)` without wrapping in `orStopped(...)` (unlike line 235 for subsequent events). If the client stalls before reading the first chunk, `done` never resolves and graceful shutdown hangs indefinitely.
  2. Lines 180–214 wait for `await iterator.next()` before registering the stream in `Streams.#open`. If a handler ignores `input.signal` while awaiting its first event, `Streams.end(grace)` observes `#open.size === 0` and resolves while the generator is still active; if it yields after `end()` resolves, `stop()` is never called.
- **Remediation:** Wrap `stream.writeSSE(opening)` in `orStopped(...)` (aborting the stream when `STOPPED`), and track pending pre-first-event iterators inside `Streams` so `end()` can await/release them within `streamGrace`.

### M6 — [Bug / Reliability — Graceful Shutdown] `src/node/index.ts`: Hard-exit timer leaves minimal budget for `app.close()` and is never cleared

- **Location:** [src/node/index.ts](file:///d:/work/hino/src/node/index.ts#L42-L80)
- **Mechanics:**
  1. `onSignal()` schedules `process.exit(1)` after `delay + timeout + 2_000`. If HTTP draining consumes close to `shutdownTimeout`, `app.close(signal)` (which drains SSE streams up to `streamGrace` = 2000ms by default, BullMQ workers, scheduled jobs, and DB pools) can be killed mid-shutdown after only ~2 seconds.
  2. The `setTimeout(...).unref()` handle is never cleared when `close(signal)` resolves cleanly; if another handle keeps the event loop alive past the timeout, the process exits with code `1` despite a successful shutdown.
- **Remediation:** Store the timer handle, clear it with `clearTimeout` in `.finally()` when `close(signal)` completes, and either provide a dedicated `closeTimeout` option or start the close-phase timer after `await closed`.

### M7 — [Bug / DI Container] `src/di/container.ts`: Circular aliases, unfollowed alias scopes, unhandled async rejection, and opaque invalid-provider error

- **Location:** [src/di/container.ts](file:///d:/work/hino/src/di/container.ts#L145-L147), [L208-L221](file:///d:/work/hino/src/di/container.ts#L208-L221), [L273](file:///d:/work/hino/src/di/container.ts#L273), [L278-L283](file:///d:/work/hino/src/di/container.ts#L278-L283), [L341-L357](file:///d:/work/hino/src/di/container.ts#L341-L357)
- **Mechanics:**
  1. Circular `useExisting` aliases (`A -> B -> A`) bypass `#path` cycle detection and recurse infinitely.
  2. `useExisting` records hardcode `scope: Scope.DEFAULT` (line 342), and `scopeOf()` / `lazy()` do not follow `record.alias`. A singleton can `inject.lazy(AliasToRequestScoped)`, pass boot validation, and fail at runtime when the lazy getter is called.
  3. Line 278 throws when a singleton async factory is resolved synchronously before `init()` awaits it, without attaching `.then(undefined, () => {})` (unlike `#sync()` at line 307), risking an `UnhandledPromiseRejection`.
  4. A malformed provider object such as `{ provide: Token }` (missing `useValue`, `useClass`, `useExisting`, or `useFactory`) falls through to line 354 and throws a raw `TypeError` reading `provider.useFactory.constructor.name`.
- **Empirical Verification:**
  - Circular `useExisting` (`A -> B -> A`): threw `RangeError: Maximum call stack size exceeded`.
  - Singleton with `inject.lazy(ReqAlias)` pointing to a `Scope.REQUEST` provider: booted without error; calling `lazy()` threw `hino: request-scoped Token(Req) was resolved outside a request.`
- **Remediation:** Track visited tokens (or push alias records onto `#path`) during alias resolution, follow aliases in `scopeOf()` and `lazy()`, attach a no-op rejection handler on the dropped promise at line 278, and validate `typeof provider.useFactory === 'function'` with a descriptive `hino:` error.

### M8 — [Bug / Drizzle] `src/drizzle/index.ts`: Cursor range/date gaps, unvalidated `limit`/`size`, float `version` accepted, and unguarded `upsert()`

- **Location:** [src/drizzle/index.ts](file:///d:/work/hino/src/drizzle/index.ts#L291-L315), [L523-L528](file:///d:/work/hino/src/drizzle/index.ts#L523-L528), [L717-L728](file:///d:/work/hino/src/drizzle/index.ts#L717-L728), [L744-L827](file:///d:/work/hino/src/drizzle/index.ts#L744-L827), [L866-L874](file:///d:/work/hino/src/drizzle/index.ts#L866-L874)
- **Mechanics & Empirical Verification (on PGlite via `dist/drizzle/index.js`):**
  1. **Valid `int32` min rejected:** `fitsColumn()` checks `Math.abs(value) <= 2 ** 31 - 1`, rejecting valid PostgreSQL `integer` minimum `-2147483648` with `InvalidCursorError`.
  2. **Out-of-range `smallint`/`bigint` and impossible dates cause `500`:** `fitsColumn()` does not range-check `number int16` (`-32768..32767`) or `bigint int64` (`-2^63..2^63-1`), and the `date` / `TIMESTAMP_TEXT` regexes accept `9999-99-99`. All four bypassed `InvalidCursorError` and threw `DrizzleQueryError`:
     - `smallint` cursor `999999` → `DrizzleQueryError`
     - `bigint` cursor `999999999999999999999999` → `DrizzleQueryError`
     - `date` cursor `'9999-99-99'` → `DrizzleQueryError`
     - `timestamp` cursor `'9999-99-99 99:99:99'` → `DrizzleQueryError`
  3. **Unvalidated `paginate({ limit })` and `batches({ size })`:** Unlike `paginateByOffset()`, `paginate()` accepts `limit: 0` and `limit: -1` (both returned `{ items: [], nextCursor: null }`), and `batches()` accepts `size <= 0` (silently yielding no batches on non-empty tables).
  4. **Float columns accepted as `version`:** `Repository('items', { version: 'score' })` accepted a `real()` (`number float`) column because line 523 checks `column.dataType.startsWith('number')` rather than excluding floats.
  5. **Unguarded `upsert()`:** Does not check `hasKey` when `target` is omitted, and does not check that every column in `target` exists on the table (`columns[key]!` passes `undefined` to Drizzle).
- **Remediation:** Check `value >= -(2 ** 31) && value <= 2 ** 31 - 1` for `int32`; add bounds for `int16` and `int64`; validate calendar dates/timestamps (or reject `22P02` / `22003` / `22007` / `22008` in cursor path); validate `Number.isInteger(limit) && limit >= 1` in `paginate()` and `size >= 1` in `batches()`; restrict `version` to integer/bigint column types; and validate `hasKey` and `target` column names in `upsert()`.

### M9 — [Bug / OpenAPI] `src/openapi/index.ts`: Declared `responses` overwritten, `$defs` collision corrupts refs, hardcoded `application/json`, and `?version=` bypass

- **Location:** [src/openapi/index.ts](file:///d:/work/hino/src/openapi/index.ts#L228-L258), [L381-L412](file:///d:/work/hino/src/openapi/index.ts#L381-L412), [L453-L455](file:///d:/work/hino/src/openapi/index.ts#L453-L455), [L498-L524](file:///d:/work/hino/src/openapi/index.ts#L498-L524)
- **Mechanics & Empirical Verification:**
  1. Lines 404–412 unconditionally assign `responses[400]`, `413`, `415`, `401`, and `403`, overwriting custom schemas explicitly declared in `route.schemas.responses`. Verified: a route declaring `responses: { 400: z.object({ myCustomError: z.string() }) }` had its `400` replaced by `ValidationProblem`.
  2. `Builder.#reserve()` hashes the raw, un-rewritten `$defs` JSON before rewriting `$ref` pointers. When two schemas share a wrapper `$def` (`Bar`) pointing to colliding inner `$def` names (`Foo` string vs `Foo` number), `#reserve()` reuses `Bar` and then overwrites `components.schemas.Bar` with the second rewrite, silently pointing route 1 to `Foo2` (`number`). Verified empirically: `r1` and `r2` both referenced `#/components/schemas/Bar`, which pointed to `Foo2` (`{ type: 'number' }`), leaving `Foo` (`{ type: 'string' }`) orphaned.
  3. `requestBody` is always emitted as `required: true` with content type `application/json`, ignoring form routes and optional body schemas.
  4. In `openapi({ apiVersion })`, the route handler (lines 521–522) checks `c.req.query('version')` and allows any known version in `?version=` to override the plugin's configured `apiVersion` pin.
- **Remediation:** Use `??=` for default error responses (`400`/`401`/`403`/`413`/`415`); rewrite `$ref`s into a canonical key before deduplicating in `#reserve()` (or deduplicate recursively in topological order); respect `options.apiVersion` when explicitly pinned; and support optional/form `requestBody` metadata.

### M10 — [Bug / Logger] `src/logger.ts`: Throwing getters crash `ConsoleLogger`, DAGs flagged `[Circular]`, prototype-chain iteration

- **Location:** [src/logger.ts](file:///d:/work/hino/src/logger.ts#L94-L103), [L136-L143](file:///d:/work/hino/src/logger.ts#L136-L143)
- **Mechanics:**
  1. `ConsoleLogger.#write()` catches only the first `JSON.stringify(entry, serialise)` error and calls `stringifyOnce(entry)` without a `try/catch`. A throwing getter or throwing `toJSON()` crashes the logger, violating its stated intent ("A logger that throws would turn a log line into an error").
  2. `stringifyOnce()` uses a flat `WeakSet` and never removes objects after exiting a branch, falsely turning shared non-circular references (DAGs) into `'[Circular]'`.
  3. Line 136 iterates `for (const key in fields)` without `Object.hasOwn(fields, key)`.
- **Empirical Verification:** `new ConsoleLogger().info('test', { bad: { get boom() { throw new Error('getter threw') } } })` threw `Error: getter threw`.
- **Remediation:** Wrap `stringifyOnce(entry)` in a fallback `try/catch` that emits a minimal safe JSON error line, track active ancestors with a stack/set (`add` before descending, `delete` after — or handle via a custom recursive serializer), and check `Object.hasOwn(fields, key)`.

### M11 — [Bug / Memory Leak & Drain Race] `src/events/index.ts`: Empty listener sets leak, `_drain()` single pass, `redisTransport` `quit()` hang

- **Location:** [src/events/index.ts](file:///d:/work/hino/src/events/index.ts#L118), [L144](file:///d:/work/hino/src/events/index.ts#L144), [L228-L236](file:///d:/work/hino/src/events/index.ts#L228-L236)
- **Mechanics:**
  1. The unsubscribe closure returned by `EventBus.on()` calls `listeners.delete(listener)` but never calls `this.#listeners.delete(name)` when `listeners.size === 0`, leaking `Map` entries for dynamic event names (e.g., per-order or per-stream channels).
  2. `_drain()` runs `await Promise.all([...this.#active])` only once; if an in-flight listener emits another event during shutdown, that cascading promise is not awaited.
  3. `redisTransport` unsubscribe calls `subscriber.quit()`, which can hang indefinitely during shutdown if Redis is unreachable or reconnecting.
- **Remediation:** Delete empty `Set` entries on unsubscribe, loop `while (this.#active.size > 0) await Promise.all([...this.#active])` in `_drain()`, and add a timeout fallback to `subscriber.disconnect?.()` (if present) on `quit()` failure/timeout.

### M12 — [Bug / Scheduling] `src/schedule/index.ts`: Unvalidated timer delays, late cron validation, hardcoded lock timeouts

- **Location:** [src/schedule/index.ts](file:///d:/work/hino/src/schedule/index.ts#L48-L55), [L85-L92](file:///d:/work/hino/src/schedule/index.ts#L85-L92), [L147-L153](file:///d:/work/hino/src/schedule/index.ts#L147-L153)
- **Mechanics:**
  1. `@Interval(ms)` and `@Timeout(ms)` do not validate `ms`. In Node.js, values `<= 0`, `NaN`, or `> 2_147_483_647` (~24.8 days, signed 32-bit max) emit a warning and clamp to `1ms`, turning a 30-day interval into a 1ms busy loop.
  2. Cron expressions are only validated in `start()`, *after* `onApplicationBootstrap()` hooks have already run side effects (e.g. migrations, connections).
  3. `LOCK_TTL` (`60_000`) and `LOCK_WAIT` (`10_000`) are module constants that cannot be tuned per deployment or per job.
- **Remediation:** Validate `Number.isFinite(ms) && ms > 0 && ms <= 2_147_483_647` inside `@Interval`/`@Timeout`; validate cron expressions during `setup()`; and expose optional `lockTtl` / `lockWait` in `ScheduleOptions`.

### M13 — [Bug / Queue Validation & Lifecycle] `src/queue/index.ts`: Unvalidated options, leaked delayed IDs on close, raw payload persisted

- **Location:** [src/queue/index.ts](file:///d:/work/hino/src/queue/index.ts#L182-L194), [L271-L277](file:///d:/work/hino/src/queue/index.ts#L271-L277), [L355-L358](file:///d:/work/hino/src/queue/index.ts#L355-L358)
- **Mechanics:**
  1. `Queues.add()` and `@Consume()` do not validate `attempts >= 1`, `backoff >= 0`, `delay >= 0`, or `concurrency >= 1`. Setting `concurrency: 0` causes `MemoryQueueAdapter.idle()` to hang indefinitely if any job is queued.
  2. `MemoryQueueAdapter.close()` clears delayed `#timers` without removing those jobs' IDs from `#ids` or waking pending `idle()` waiters.
  3. `Queues.add()` awaits `validate(queue, payload)` but discards the validated return value, persisting the raw `payload` to the adapter. Extra or stripped fields (e.g. from Zod stripping unknown/sensitive keys) still end up stored in Redis or memory.
- **Remediation:** Validate numeric options at `add()` and `setup()`/`_collect()`; clean up `#ids` and resolve `#idle` waiters in `MemoryQueueAdapter.close()`; and document (or provide an opt-in) for persisting the validated output when schema transforms are reversible/JSON-safe.

### M14 — [Bug / Health Shutdown] `src/app.ts`: Single `/health` endpoint ignores `app.closing`

- **Location:** [src/app.ts](file:///d:/work/hino/src/app.ts#L539-L553)
- **Mechanics:** When configured with `health: { live: true, ready: true }`, the readiness endpoint returns `503 { status: 'closing', checks: {} }` once `app.closing` is `true`. When configured with the default `health: true` (single `/health` endpoint), it continues invoking `checkHealth()` probes even while shutdown is underway and dependencies may already be closing.
- **Remediation:** Check `if (app.closing) return c.json({ status: 'closing', checks: {} }, 503)` in the single `/health` handler as well (or document the behavioral difference if intentional for combined probes).

---

## Section 3: Low-Severity Bugs, Edge Cases & Tooling/Packaging Defects

| ID | Location | Issue | Suggested Fix |
| --- | --- | --- | --- |
| L1 | [src/auth/index.ts](file:///d:/work/hino/src/auth/index.ts#L14) | `CALLER = 'caller'` uses an unprefixed Hono context variable name (unlike `READ = 'hino.auth.read'`), risking collisions with user middleware. | Namespace internal variable (e.g. `'hino.auth.caller'`) since callers read via `callerKey()`. |
| L2 | [src/drizzle/index.ts](file:///d:/work/hino/src/drizzle/index.ts#L930) | `constraints[cause.constraint]` lacks an `Object.hasOwn` guard, risking prototype property lookups (e.g. `toString`, `constructor`). | Use `Object.hasOwn(constraints, cause.constraint)` or a `Map`. |
| L3 | [src/http/router.ts](file:///d:/work/hino/src/http/router.ts#L343), [L356-L367](file:///d:/work/hino/src/http/router.ts#L356-L367) & [src/http/view.ts](file:///d:/work/hino/src/http/view.ts#L81) | Returning `reply(200)` with `undefined` value on a route with a non-null `responses[200]` schema skips validation and sends an empty `200`; `@Header()` decorators are skipped when handlers return a raw `Response`; negative/`NaN` `bodyLimit` is not validated. | Validate `filled` against non-null `responses[status]`, apply `@Header()` safely when appropriate (or document raw `Response` override), and assert `Number.isFinite(max) && max >= 0`. |
| L4 | [src/mcp/index.ts](file:///d:/work/hino/src/mcp/index.ts#L305-L311) | `tools().execute()` does not lowercase/deduplicate header names (so `call.headers` with `'Content-Type'` or `'Accept'` can duplicate or fight `versionHeaders`), and hardcodes `http://localhost` as origin. | Normalize headers via lowercase map (or `new Headers()`), matching `hino/client`. Allow optional `origin` if needed. |
| L5 | [src/client/index.ts](file:///d:/work/hino/src/client/index.ts#L226), [L272-L277](file:///d:/work/hino/src/client/index.ts#L272-L277), [L288](file:///d:/work/hino/src/client/index.ts#L288), [L299](file:///d:/work/hino/src/client/index.ts#L299) | `isJson` regex (`/[/+]json\b/`) is case-sensitive and uses `\b`; `input.cookies` overwrites any caller-provided `cookie` header without validating cookie names; `200` empty responses without `content-type` return `""` instead of `undefined` when `!route.withStatus`; `readEvents` checks `typeof parsed === 'object'` without excluding `null`/arrays. | Make `isJson` case-insensitive with `(?:\s*;|$)`, validate cookie names / merge carefully, handle `null`/array problem payloads safely, and clarify empty-body semantics. |
| L6 | [src/better-auth/index.ts](file:///d:/work/hino/src/better-auth/index.ts#L129), [L137](file:///d:/work/hino/src/better-auth/index.ts#L137) | Only `['GET', 'POST']` are mounted on `basePath/*`, which can reject better-auth plugins exposing `DELETE`/`PUT`/`PATCH` endpoints. | Verify required HTTP methods across official better-auth plugins or make methods configurable (or support `PATCH`/`PUT`/`DELETE` as needed). |
| L7 | [src/app.ts](file:///d:/work/hino/src/app.ts#L482-L499) | Passing an existing `options.hono` instance silently overwrites its `onError` and `notFound` handlers. | Document this clearly on `AppOptions.hono` (or compose with existing handlers where possible). |
| L8 | [src/vite/index.ts](file:///d:/work/hino/src/vite/index.ts#L36) | `file.includes('/node_modules/')` only checks forward slashes; backslash paths on Windows may not match. | Use `/[\\/]node_modules[\\/]/`. |
| L9 | [test/node/listen.test.ts](file:///d:/work/hino/test/node/listen.test.ts#L37-L39) | **Flaky test observed live:** failed during full `pnpm.cmd test` with `TypeError: fetch failed / read ECONNRESET` because `setTimeout(30)` races with `server.close('SIGTERM')` and `closeIdleConnections()` under parallel load. Passed on isolated re-run. | Replace the 30ms sleep with a promise resolved inside the `/slow` handler once the request has arrived. |
| L10 | [scripts/check-guides.mjs](file:///d:/work/hino/scripts/check-guides.mjs#L26-L42), [L86](file:///d:/work/hino/scripts/check-guides.mjs#L86) | **Windows `EPERM` observed live** on `rmSync(out, { recursive: true, force: true })` (missing `maxRetries`/`retryDelay` used in `scripts/check-starter.mjs`), and `MODULES` omits `hino/braceml`, `hino/mcp`, `hino/vite`, `hino/queue/bullmq`, and `hino/client/manifest`. Also note that concurrent runs of `check-guides.mjs` share `.tmp/guides`. | Add `{ recursive: true, force: true, maxRetries: 10, retryDelay: 200 }` (or use a unique temp dir) and add the missing subpath exports to `MODULES`. |
| L11 | [biome.json](file:///d:/work/hino/biome.json#L21) | Uses deprecated `linter.rules.recommended`, producing a deprecation info banner on every `pnpm lint` under Biome `2.6.11`. | Run `biome migrate` (switch to `preset`). |
| L12 | [package.json](file:///d:/work/hino/package.json#L27-L32) | `"files"` omits `docs/banner.png`, which [README.md](file:///d:/work/hino/README.md#L1) embeds via relative path `docs/banner.png`. On npmjs.com, this image will be broken. | Add `"docs/banner.png"` to `"files"`, or use a raw GitHub URL in `README.md`. |

---

## Section 4: Missing Features & Architectural Improvements (Pre-1.0)

1. **JWKS & Key Rotation in `hino/auth/jwt`:**
   - Currently `jwtAuth()` accepts only a single static key (`secret`) resolved once at boot. Real OIDC integrations (Auth0, Clerk, Cognito, Microsoft Entra ID) and zero-downtime key rotation require JWKS / `kid`-based key lookup (`verifyWithJwks` of `hono/jwt` or an async key resolver).
2. **CSRF Protection Guidance & Wiring for Cookie Auth and BraceML Forms:**
   - `jwtAuth({ cookie })`, `betterAuthPlugin()`, and `@Render()` POST forms all rely on browser cookies. Provide documented wiring (and/or a safe helper) for Hono's `csrf()` middleware and strict `SameSite` cookie defaults.
3. **Multipart / `FormData` & Binary Support in `hino/client` and `hino/openapi`:**
   - `src/http/schema.ts` already parses `multipart/form-data` and `application/x-www-form-urlencoded`, but `hino/client` always calls `JSON.stringify(input.body)` and `hino/openapi` always documents `application/json`.
4. **API Version Selection in `hino/client/manifest` and `hino/mcp`:**
   - `createClientManifest()` ([src/client/manifest.ts](file:///d:/work/hino/src/client/manifest.ts#L31)) and `tools()` ([src/mcp/index.ts](file:///d:/work/hino/src/mcp/index.ts#L162)) silently keep only the first version of a multi-version handler. Add an `apiVersion` option matching `createOpenApiDocument({ apiVersion })`.
5. **Expanded PostgreSQL Error Mapping & Optional Signed Cursors in `hino/drizzle`:**
   - `databaseErrors()` handles `23505`, `23503`, `40001`, `40P01`, `57014`, and `55P03`, but not `23514` (`check_violation`), `23P01` (`exclusion_violation`), or optionally `23502` (`not_null_violation`).
   - Pagination cursors are unsigned base64url JSON; consider optional HMAC cursor signing for deployments that paginate over sensitive columns (e.g., emails or monetary amounts) so clients cannot read or fabricate sort boundary values.
6. **Observability & Log Redaction:**
   - Add an opt-in `redact` field list (e.g. `password`, `authorization`, `cookie`, `token`) to `ConsoleLogger`, and consider a lightweight route-level telemetry hook or OpenTelemetry guide leveraging `app.routes()` parameterized route templates.
7. **Repository Security & Release Hygiene:**
   - Add `SECURITY.md` with vulnerability reporting instructions before public npm launch.
   - Add automated dependency updates (Dependabot/Renovate) and a `pnpm audit --audit-level=high` (or equivalent) check in CI.
   - Add a `pnpm pack --dry-run` tarball verification step in CI (confirming `dist/`, `docs/banner.png`, `docs/llms.txt`, and `examples/` are packaged as expected).

---

## Prioritized Remediation Roadmap

### Immediate (before 0.24 / next milestone)
- **S1** (`hino/mcp`): Reject missing/empty required path params and normalize dot-segment checks.
- **S2** (`hino/client`): Reject leading slashes / empty segments in wildcard params and prevent `//host` URLs.
- **S3** (`hino/drizzle`): Reject empty nested filter objects (`{ col: {} }`, `{ NOT: {} }`) in `#matching()`.
- **S4** (`hino/mcp`): Add default `bodyLimit` to `/mcp`.
- **S5** (`hino/queue`): Scope `MemoryQueueAdapter` job IDs per queue and avoid auto-ID collisions.
- **M1–M4**: Fix `Content-Type` regexes, `HttpException` status/header handling, `better-auth` `5xx` detail leakage, and `Set-Cookie` propagation.

### Short-Term (stabilization)
- **M5–M14**: SSE first-write/pre-event tracking, `listen()` shutdown timer, DI alias cycle/scope handling, Drizzle cursor validation and `limit`/`size`/`version`/`upsert` guards, OpenAPI `??=` and `$defs` rewrite ordering, `ConsoleLogger` throwing-getter safety, `EventBus` listener cleanup and drain loop, `schedule` timer validation, `queue` option validation and close cleanup, and single `/health` `app.closing` check.
- **L9–L12**: Deflake `test/node/listen.test.ts`, harden `scripts/check-guides.mjs` for Windows, migrate `biome.json`, and fix `docs/banner.png` packaging.

### Pre-1.0 / Feature Additions
- **L1–L8** minor cleanups and documentation updates.
- JWKS support in `hino/auth/jwt`, CSRF guidance, `FormData` client/OpenAPI support, `apiVersion` selection in client manifest and MCP, expanded Drizzle error codes & optional signed cursors, log redaction, and `SECURITY.md` + CI supply-chain checks.
