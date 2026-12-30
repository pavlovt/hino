# The tracker with React

The task tracker in React 19 with Vite, React Compiler,
[re-runes](https://pavlovt.github.io/projects/re-runes/) and [torioki](https://pavlovt.github.io/projects/torioki/):
sign-in, the list of the projects, a board with its filters in the address, a task with its comments and files, and
the settings with the members. It fetches in the browser, from the API of [`api`](../api). The guide is
[re-runes and torioki](../../docs/re-runes.md).

- The queries, the writes, the address and the session are in [`tracker-client`](../tracker-client), which the checks
  with Vue and Angular use too. The components here only read it and call its methods.
- `server.js` gives the API of `tracker-api` and serves the built app with `serveApp()` of `hinojs/node`.

## Run it

In `integrations`, after `pnpm install`:

```powershell
pnpm --filter tracker-react dev:api  # the API on port 4000
pnpm --filter tracker-react dev      # the tracker on http://localhost:3000, in a second terminal
```

As in production, one process with the built app:

```powershell
pnpm --filter tracker-react build
pnpm --filter tracker-react start    # http://localhost:3000
```

The settings are in `.env.example`; put your own in `.env`, with a secret of your own.

The browser tests are `pnpm test:e2e --project=react` and `pnpm test:e2e:cache --project=react`, after `pnpm build`:
[`e2e/tracker.spec.ts`](../e2e/tracker.spec.ts), [`e2e/back.spec.ts`](../e2e/back.spec.ts),
[`e2e/accounts.spec.ts`](../e2e/accounts.spec.ts) and [`e2e/cache.spec.ts`](../e2e/cache.spec.ts). The tests of Back
need a browser that keeps the page: they are skipped without `BROWSER_CHANNEL`.
