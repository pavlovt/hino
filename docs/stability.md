# Stability: what is stable and what is experimental

Hino is before 1.0, so a minor version may break something, and the changelog says what. This page says
which entries of the package are meant to stay as they are, which may still change and why, how a name is
retired, and which versions get fixes.

## The entries

**Stable** means that the entry is finished as far as its guide describes it: a change that breaks an
application is avoided, and when one is needed it follows [the rule below](#how-a-name-is-retired).

**Experimental** means that the entry works and is tested, and that it may change in any minor version
without the old name staying. The table gives the reason and what would make the entry stable.

| Entry | Status | Why, and what would make it stable |
|---|---|---|
| `hinojs` | stable | |
| `hinojs/node`, `hinojs/testing`, `hinojs/tasks`, `hinojs/vite` | stable | |
| `hinojs/schedule`, `hinojs/events`, `hinojs/queue`, `hinojs/queue/bullmq` | stable | |
| `hinojs/cache`, `hinojs/lock`, `hinojs/rate-limit`, `hinojs/idempotency`, `hinojs/resilience`, `hinojs/loader` | stable | |
| `hinojs/upload`, `hinojs/storage`, `hinojs/storage/s3` | stable | |
| `hinojs/openapi`, `hinojs/mcp`, `hinojs/client`, `hinojs/client/manifest`, `hinojs/graphql` | stable | |
| `hinojs/auth`, `hinojs/auth/jwt`, `hinojs/better-auth`, `hinojs/brace-auth` | stable | |
| `hinojs/webhooks`, `hinojs/ws`, `hinojs/mail`, `hinojs/mail/smtp`, `hinojs/i18n`, `hinojs/otel`, `hinojs/braceml` | stable | |
| `hinojs/cloudflare`, `hinojs/cloudflare/objects` | stable | Tested on `workerd`, the runtime of Workers, and not on a deployed Worker: see [Cloudflare Workers](cloudflare.md). |
| `hinojs/postgres` | stable | |
| `hinojs/drizzle`, `hinojs/drizzle/sqlite`, `hinojs/drizzle/node-sqlite`, `hinojs/drizzle/factory`, `hinojs/drizzle/zod` | experimental | Drizzle 1.0 is a release candidate, and its API may still change under these entries. Stable once Drizzle 1.0 is released and the tests pass on it. |
| `hinojs/outbox` | experimental | It is built on `hinojs/drizzle`. Stable with it. |
| `hinojs/outbox/kysely`, `hinojs/outbox/prisma`, `hinojs/outbox/sql` | experimental | New in 0.66.0, and no application has used them yet. Stable after a time of use without a change of their API. |

An entry can be stable on Node and still be untried on another runtime. The table of
[Other runtimes](runtimes.md#what-works) says for each entry what ran on Bun, on Deno and on AWS Lambda,
and "not tried" there means what it says: the entry may work, and nothing promises it. Nothing ran on an
Azure host, on a deployed Cloudflare Worker, or against S3 of AWS or R2 of Cloudflare.

What a peer has to be is in the `peerDependencies` of the package: each has a lowest version that the tests
pass on, and ends at the newest major version that was tested. A new major version of a peer comes with a
minor version of Hino.

## How a name is retired

From 1.0 on:

1. The old name stays for at least one minor version. It is marked `@deprecated`, with the new name, so
   that an editor shows it, and the changelog has a line under "Deprecated".
2. It is removed in the next major version, with a line under "Removed".

Before 1.0 a minor version may remove a name, and the changelog says so under "Changed" or "Removed".
`pnpm check:api` in Hino's CI compares the public types of every entry with a record in `api/`, and fails
when an export is removed or narrowed without such a line.

Deprecated now: `testDatabase()` and `TestDatabaseOptions` of `hinojs/drizzle`, the old names of
`memoryDatabase()` and `MemoryDatabaseOptions`. They are removed before 1.0.

An experimental entry is outside of this rule until it is stable.

## Which versions get fixes

Before 1.0, a fix goes into a new version, and older versions are not patched.

After 1.0: the last minor version of the current major version gets fixes, and the last minor version of
the major version before it gets security fixes for six months after the new one came out.
[`SECURITY.md`](https://github.com/pavlovt/hino/blob/main/SECURITY.md) says how to report a problem.
