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

Hino is before 1.0. Fixes go into a new version on npm; older versions are not patched.

After 1.0: the last minor version of the current major version gets fixes, and the last minor version of
the major version before it gets security fixes for six months after the new one came out.
[`docs/stability.md`](docs/stability.md) has this beside what is stable and what is experimental.

## What counts

A problem in Hino itself: in `src/`, in the starter that `create-hinojs` writes, or in
what the guides tell you to do. For example a route that can be reached past its guards, a
response that leaks what its schema leaves out, or a default that is unsafe.

A problem in a dependency (Hono, Drizzle, better-auth, BullMQ, the MCP SDK and the others)
is that project's to fix: report it there. Tell us too when Hino's use of it makes the
problem worse, or when a Hino option could have kept it out.

## Past reviews

The findings of the reviews so far, and what was done about each, are in
[CHANGELOG.md](CHANGELOG.md) under 0.21.1, 0.21.2, 0.22.0, 0.23.1, 0.37.1, 0.42.0 to 0.45.0,
0.60.0 and 0.61.0, with tests in `test/`.

What an application has to switch on itself is in [Security](docs/security.md).
