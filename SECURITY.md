# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it in private through GitHub: on the repository's **Security** tab, choose
**Report a vulnerability**
([direct link](https://github.com/pavlovt/hino/security/advisories/new)). Say what you
found, which version or commit it is in, and how to reproduce it. A small test or script
helps most.

You can expect an answer within a week. When a report is confirmed, the fix and a test for
it are released first, and the advisory is published after, with credit to you unless you
would rather not be named.

## Supported versions

Hino is before 1.0 and nothing is published to npm yet. Fixes go into the newest version
on `main`; older versions are not patched.

## What counts

A problem in Hino itself: in `src/`, in the starter that `create-hinojs` writes, or in
what the guides tell you to do. For example a route that can be reached past its guards, a
response that leaks what its schema leaves out, or a default that is unsafe.

A problem in a dependency (Hono, Drizzle, better-auth, BullMQ, the MCP SDK and the others)
is that project's to fix: report it there. Tell us too when Hino's use of it makes the
problem worse, or when a Hino option could have kept it out.

## Past reviews

The findings of the reviews so far, and what was done about each, are in
[CHANGELOG.md](CHANGELOG.md) under 0.21.1, 0.21.2, 0.22.0 and 0.23.1, with tests in
`test/regressions.test.ts`, `test/audit.test.ts` and `test/audit-0.23.1.test.ts`.
