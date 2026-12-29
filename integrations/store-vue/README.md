# The store with Vue

The store in Vue 3.5 with Vite and [re-runes](https://pavlovt.github.io/projects/re-runes/). It has the same
pages as [`store-react`](../store-react) and behaves as it does: the catalogue, the search, a product whose
stock changes while it is open, the cart, the checkout, accounts and orders, and the admin. It fetches in the
browser, from the GraphQL endpoint of [`store-api`](../store-api), with `createGraphqlClient` of
`hinojs/client` and the documents of [`store-documents`](../store-documents).

- The queries, the mutations and the address are in [`store-client`](../store-client), the same files as in React.
  The components here only read it and call its functions.
- `server.js` serves the built app with `serveApp()` of `hinojs/node`, and gives the cookies of its question about the admin to the page's response, so that a renewed or an
  ended session reaches the browser.
- A field that shows what the address or the store says has it as an attribute (`:value.attr`), so that what was
  typed stays when the component renders again.

## Run it

In `integrations`, after `pnpm install`:

```powershell
pnpm --filter store-vue dev:api  # the API on port 4000
pnpm --filter store-vue dev      # the store on http://localhost:3000, in a second terminal
```

As in production, one process with the built app:

```powershell
pnpm --filter store-vue build
pnpm --filter store-vue start    # http://localhost:3000
```

The settings are in `.env.example`; put your own in `.env`, with a secret of your own.

The browser tests are `pnpm test:e2e:store`, after `pnpm build`: [`e2e/store.spec.ts`](../e2e/store.spec.ts),
without its test for a browser that has no JavaScript, [`e2e/store-back.spec.ts`](../e2e/store-back.spec.ts), and
those that the stores which fetch in the browser share: [`e2e/store-react`](../e2e/store-react) for the requests,
the live stock, the admin's forms and what is kept after a sign-out, and [`e2e/store-spa`](../e2e/store-spa) for
the session's cookie. The tests of Back need a browser that keeps the page: they are skipped without
`BROWSER_CHANNEL`.
