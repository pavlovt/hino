# The store with React

The store in React 19 with Vite, React Compiler and
[re-runes](https://pavlovt.github.io/projects/re-runes/): the catalogue with its filters and pages, the
search with suggestions, a product whose stock changes while it is open, the cart, the checkout with a
faked payment, accounts and orders, and the admin: products with their variants, stock and photos, and the
orders to ship. It fetches in the browser, from the GraphQL endpoint of
[`store-api`](../store-api), with `createGraphqlClient` of `hinojs/client` and the documents of
[`store-documents`](../store-documents).

- A query is a `resource`, with the variables as its source. There is no second cache.
- A mutation is a function in [`src/store/actions.ts`](src/store/actions.ts), or in
  [`src/store/admin-actions.ts`](src/store/admin-actions.ts), which says what it made old. What becomes old together is a group in [`src/store/groups.ts`](src/store/groups.ts). The group
  `visitor` is cleared at a sign-in and a sign-out, so that nothing of one visitor is left for the next.
- The queries of one visitor ask who that is. When the session has changed in another tab, their answer says so,
  and the header and what was kept of the last visitor go. A changed role is another visitor too.
- Back can show a page that the browser kept in memory, without a request. `instance.rune.ts` then clears the group
  `visitor` and the header, which names them, and the header asks again.
- The subscription `stockChanged` feeds `update()` of the product's resource.
- `server.js` asks the API who may see `/admin`, so that the page of a customer has the status 403. What the
  pages show is still decided by the API alone.

## What each mutation drops

`set` writes the answer, `invalidate` asks again (now if it is on the screen, else when it is opened), and
`clear` forgets. The groups are `visitor` (cart, checkout, account, orders, a product, all of the admin),
`products` (home, lists, search and suggestions, a product and its reviews, the admin's products) and
`orderLists` (of the account and of the admin). The header is in no group.

| Mutation | `set` | `invalidate` | `clear` |
| --- | --- | --- | --- |
| `addToCart`, `changeCart`, `applyVoucher` | cart, the header's number | | checkout |
| ... with an answer that is not the newest, or is the last visitor's | | cart, header | checkout |
| `checkout` | cart, the header's number | `products` | checkout, account, `orderLists` |
| `payOrder`, `cancelOrder` | the order | `orderLists`, `products` | |
| ... refused | | the order, `orderLists` | |
| `addReview` | | `products` | |
| `signIn`, `signUp`, `signOut` | the header's name and number | | `visitor` |
| `createProduct` | | `products` | |
| `updateProduct`, `saveVariants` | the admin's product | `products` | |
| `removePhoto` | the admin's product | `products` | |
| the upload of a photo | | `products` | |
| `changeStock` | | `products` | |
| `shipOrder` | the admin's order | `orderLists` | |

No mutation of the admin changes the header: there is none for categories, and a cart keeps its number of
things. The cart, the checkout and the page of an order ask again each time they are opened.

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
