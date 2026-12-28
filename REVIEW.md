# Hino Framework Review

> **Answered** by 0.24.0, before the work had milestones: see `CHANGELOG.md`, and "Open items from
> finished milestones" in `PLAN.md` for what was left alone. It describes 0.23.0, not Hino today.

- **Reviewed version:** `hino` `0.23.0` (2026-12-23)
- **Companion audit:** See [AUDIT.md](AUDIT.md) for the detailed bug, security, and reliability findings.

## Overall Take

Hino is unusually well-designed — easily one of the sharpest "structured layer on Hono" architectures out there. Most Nest-on-Hono attempts blindly copy `@Module`, `reflect-metadata`, and `@Body()`/`@Param()` parameter decorators, inheriting all of NestJS's ceremony and runtime overhead. Hino instead makes three opinionated bets that fit together cleanly:

1. **One route contract object** (`{ params, query, headers, cookies, body, response/responses }`) on Standard Schema, which drives validation, handler typing, response stripping, OpenAPI 3.1, the typed client, and MCP tools from one declaration.
2. **Zero-module DI with field `inject()` on TC39 decorators** — drops `@Module` wiring and `reflect-metadata` while keeping services declarative and overridable in tests.
3. **Compile-at-boot, single-closure-per-route execution** — preserves Hono's speed (~91–108% of hand-written Hono) and never hides `app.hono`.

The codebase itself (~7.3k LOC across 38 files) shows strong engineering taste: almost zero core dependencies (`@standard-schema/spec` only), clear error messages written specifically to catch NestJS habits, RFC 9457 `problem+json` everywhere, and thoughtful boot-time checks (`requireGuards`, `checkRoles`, view pre-compilation, non-singleton `@Cron`/`@OnEvent`/`@Consume` rejection).

The flip side is that it is still **pre-1.0, Node-only, unpublished, and sitting on a bleeding-edge toolchain** (TC39 decorators + Hono 5 + Drizzle 1.0-rc + Zod 4), and several newer modules still have trust-breaking edge cases (documented in [AUDIT.md](AUDIT.md)).

## Pros of Using Hino

- **High leverage from one route contract (no codegen):** Declaring schemas once gives you request validation, compile-time handler type checking, automatic response filtering (so fields like `passwordHash` don't leak), OpenAPI 3.1, a typed client (`hino/client`), and AI agent tools (`hino/mcp`).
- **Structure without NestJS's worst friction:** No `@Module` import/export graphs, no `reflect-metadata`, no `experimentalDecorators`, no `class-validator`/`class-transformer`, and no per-request pipe/interceptor stack.
- **Plain Hono escape hatch:** `app.hono` is an ordinary Hono instance. Standard Hono middleware (`cors`, `csrf`, `requestId`, `secureHeaders`, `etag`) works directly, and raw Hono routes can live beside controllers.
- **Strong fail-fast boot guarantees:** Missing guards (`requireGuards`), unwired `@Roles()` without `RolesGuard`, duplicate routes with different param names (`/users/:id` vs `/users/:userId`), missing BraceML views, bad env config (`createConfig`), and accidental non-singleton jobs/listeners all fail at boot rather than in production.
- **Pragmatic opt-in batteries:** `hino/drizzle` (implicit `AsyncLocalStorage` transactions + `afterCommit` + keyset pagination + optimistic locking), `hino/auth` + `hino/better-auth`, `hino/queue` (in-memory + BullMQ), `hino/schedule` (with Redis tick locks), `hino/events` (with Redis pub/sub broadcast), `hino/braceml`, and `hino/mcp` cover most real backend needs with a consistent plugin model.
- **Genuinely AI-coding-agent friendly:** One tested example per feature, `docs/llms.txt`, `docs/for-agents.md`, and runtime errors that directly correct NestJS habits make it much easier for coding agents to write idiomatic code on the first try.

## Cons & Trade-Offs

- **TC39 decorator toolchain friction (biggest adoption hurdle):** Node's native type stripping doesn't run decorators yet, Vite 8 / Vitest 5 require `hino/vite` (`decorators()` via esbuild), `tsc`/`esbuild` must target below `ESNext`, and `Symbol.metadata` still requires a polyfill (`src/polyfill.ts`). Users who don't read `docs/build-tools.md` will hit setup friction immediately.
- **Bleeding-edge dependency matrix:** Requires Node `>=22.12`, Hono `^5.0.0`, Zod `>=4.0.0`, and `drizzle-orm` `>=1.0.0-rc.6` (with `better-auth` `1.7.x`). Great for greenfield 2026 projects, hard to adopt in existing codebases or conservative LTS environments.
- **Field `inject()` hurts plain unit testing:** Because `@Injectable()` classes cannot take constructor arguments and `inject()` relies on an ambient synchronous context (`src/di/inject.ts`), you can't simply do `new UserService(fakeRepo)` in a pure unit test. You currently have to boot `createTestApp()` even to test a single service class.
- **Node-only ecosystem today:** Although core HTTP is Web Standards via Hono, `hino/node`, `hino/braceml` (`node:fs`), `hino/drizzle` (`node:async_hooks`, `node:timers/promises`), `hino/events` (`node:crypto`), and `hino/schedule` (`croner`) assume Node. Teams targeting Cloudflare Workers or edge runtimes can't use most plugins yet.
- **Broad surface area in a single package:** Bundling core HTTP/DI alongside fast-moving or niche integrations (`drizzle-orm` RC, `better-auth`, `@modelcontextprotocol/sdk`, `bullmq`, `@braceml/html`) means 11 optional peer dependencies in one `package.json`. Keeping all of them synchronized as upstream peers ship breaking changes will become a real maintenance tax.
- **Pre-1.0 maturity & ecosystem gaps:** Unpublished on npm, single-author bus factor, no third-party ecosystem yet, and a handful of subtle edge cases in newer modules (MCP path param collapsing, `MemoryQueueAdapter` ID collisions, `deleteMany({ col: {} })`, `better-auth` cookie dropping on error/raw responses).
- **Notable missing production pieces:** No JWKS / key rotation in `hino/auth/jwt`, no `FormData`/multipart support in `hino/client` or `hino/openapi`, no built-in log redaction or OpenTelemetry hooks, PostgreSQL-only repositories in `hino/drizzle`, and no WebSockets abstraction.

## Strategic Suggestions

1. **Fix the trust-breaking edge cases before publishing:**
   Hino's strongest selling point is "safe defaults and guarantees you can rely on." Before any public release, close the 5 high-severity issues in [AUDIT.md](AUDIT.md) (MCP required-param allowlist escape + `/mcp` body limit, `hino/client` wildcard `//host` URLs, `hino/drizzle` `deleteMany({ col: {} })` full-table wipe, and `MemoryQueueAdapter` silent job drops) plus the `better-auth` `5xx`/cookie issues and `listen()` shutdown timer budget.
2. **Add an isolated service-testing helper to `hino/testing`:**
   Export a tiny helper (e.g. `createTestContainer({ providers, overrides })` or `instantiate(UserService, overrides)`) so developers can unit-test individual `@Injectable()` services in milliseconds without booting an entire HTTP `App`. That removes the biggest ergonomic drawback of field `inject()` compared to constructor injection.
3. **Finish contract parity across client, OpenAPI, and MCP:**
   Your single-contract story is a killer feature, so close the places where modules disagree:
   - Support `FormData` / `URLSearchParams` in `hino/client` and `multipart/form-data` / optional `requestBody` in `hino/openapi` (matching `src/http/schema.ts`).
   - Add `apiVersion` selection to `createClientManifest()` and `tools()` (matching `createOpenApiDocument({ apiVersion })`).
4. **Harden the production auth & observability story:**
   - Add JWKS / dynamic key lookup (`verifyWithJwks`) to `hino/auth/jwt` — almost every real OIDC setup needs it.
   - Add an explicit CSRF guide/recipe (wiring Hono's `csrf()` middleware) wherever cookie auth (`jwtAuth({ cookie })`, `betterAuthPlugin`) or BraceML POST forms are documented.
   - Add an optional `redact` list to `ConsoleLogger` and a thin route-level observability/OTel guide using `app.routes()` templates.
5. **Reconsider packaging boundaries before v1.0:**
   Before locking in v1.0 semver, decide whether fast-moving adapters (`hino/drizzle`, `hino/better-auth`, `hino/mcp`, `hino/braceml`) should stay as subpath exports of `hino` (where an upstream breaking change in `better-auth` or `drizzle-orm` forces a major bump of `hino` itself) or eventually live as thin sibling packages (`@hino/drizzle`, `@hino/better-auth`, etc.) while keeping core `hino` rock-stable.
6. **Decide on the package name early and ship a `0.x` to npm:**
   `PLAN.md` notes the name collision with Hino Motors (searchability + potential trademark risk). If you ever plan to rename, do it before publishing. Otherwise, the framework is already far more tested and documented than most `1.0` releases — publishing a `0.24` after fixing the audit findings and getting real users on it will give you far better signal than adding more milestones in isolation.
