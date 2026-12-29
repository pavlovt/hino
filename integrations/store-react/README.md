# The store with React

The shop of the store, without its admin, in React 19 with Vite, React Compiler and
[re-runes](https://pavlovt.github.io/projects/re-runes/): the catalogue with its filters and pages, the
search with suggestions, a product whose stock changes while it is open, the cart, the checkout with a
faked payment, accounts and orders. It fetches in the browser, from the GraphQL endpoint of
[`store-api`](../store-api), with `createGraphqlClient` of `hinojs/client` and the documents of
[`store-documents`](../store-documents).

- A query is a `resource`, with the variables as its source. There is no second cache.
- A mutation is a function in [`src/store/actions.ts`](src/store/actions.ts), which says what it made
  old. What becomes old together is a group in [`src/store/groups.ts`](src/store/groups.ts). The group
  `visitor` is cleared at a sign-in and a sign-out, so that nothing of one visitor is left for the next.
- The subscription `stockChanged` feeds `update()` of the product's resource.

## Run it

In `integrations`, after `pnpm install`:

```powershell
pnpm --filter store-react dev:api  # the API on port 4000
pnpm --filter store-react dev      # the shop on http://localhost:3000, in a second terminal
```

As in production, one process with the built app:

```powershell
pnpm --filter store-react build
pnpm --filter store-react start    # http://localhost:3000
```

The settings are in `.env.example`; put your own in `.env`, with a secret of your own. The first start
fills the database with made-up rows, and the log says which accounts there are.

The browser tests are `pnpm test:e2e:store`, after `pnpm build`: the shop part of
[`e2e/store.spec.ts`](../e2e/store.spec.ts), and
[`e2e/store-react`](../e2e/store-react) for the requests, the live stock and what is kept after a sign-out.
