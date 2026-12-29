# The store with React

The store in React 19 with Vite, React Compiler and
[re-runes](https://pavlovt.github.io/projects/re-runes/): the catalogue with its filters and pages, the
search with suggestions, a product whose stock changes while it is open, the cart, the checkout with a
faked payment, accounts and orders, and the admin: products with their variants, stock and photos, and the
orders to ship. It fetches in the browser, from the GraphQL endpoint of
[`store-api`](../store-api), with `createGraphqlClient` of `hinojs/client` and the documents of
[`store-documents`](../store-documents).

- The queries, the mutations and the address are in [`store-client`](../store-client), which the stores with Vue and
  Angular use too. The components here only read it and call its functions.
- `server.js` serves the built app with `serveApp()` of `hinojs/node`. Before that it asks the API who may see `/admin`, so that the page of a customer has the status 403. What the
  pages show is still decided by the API alone.

## Run it

In `integrations`, after `pnpm install`:

```powershell
pnpm --filter store-react dev:api  # the API on port 4000
pnpm --filter store-react dev      # the store on http://localhost:3000, in a second terminal
```

As in production, one process with the built app:

```powershell
pnpm --filter store-react build
pnpm --filter store-react start    # http://localhost:3000
```

The settings are in `.env.example`; put your own in `.env`, with a secret of your own. The first start
fills the database with made-up rows, and the log says which accounts there are.

The browser tests are `pnpm test:e2e:store`, after `pnpm build`: [`e2e/store.spec.ts`](../e2e/store.spec.ts),
without its test for a browser that has no JavaScript, [`e2e/store-back.spec.ts`](../e2e/store-back.spec.ts), and
those that the stores which fetch in the browser share: [`e2e/store-react`](../e2e/store-react) for the requests,
the live stock, the admin's forms and what is kept after a sign-out, and [`e2e/store-spa`](../e2e/store-spa) for
the session's cookie. The tests of Back need a browser that keeps the page: they are skipped without
`BROWSER_CHANNEL`.
