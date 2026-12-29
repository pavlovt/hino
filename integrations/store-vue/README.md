# The store with Vue

The store in Vue 3.5 with Vite and [re-runes](https://pavlovt.github.io/projects/re-runes/). It has the same
pages as [`store-react`](../store-react) and behaves as it does: the catalogue, the search, a product whose
stock changes while it is open, the cart, the checkout, accounts and orders, and the admin. It fetches in the
browser, from the GraphQL endpoint of [`store-api`](../store-api), with `createGraphqlClient` of
`hinojs/client` and the documents of [`store-documents`](../store-documents).

- A query is a `resource` of `@re-runes/vue/reactivity`, with the variables as its source. There is no second
  cache.
- A resource of a module is never stopped in Vue, so each one has a source that is there only on its page. The
  queries without variables (home, cart, checkout, account) have a source too, in
  [`src/store/shop.rune.ts`](src/store/shop.rune.ts): without it a `clear()` or an `invalidate()` would ask for a
  page that is not open.
- What a mutation drops is as in React: see the table in
  [`store-react/README.md`](../store-react/README.md#what-each-mutation-drops). The one difference is that the
  cart is written with `set(value, { for })`, which keeps it while the cart's page is not open.
- A page that the browser kept whole and shows again on Back drops what is one visitor's, the header's answer with
  their name included, and the header asks who is here.
- A mutation of the admin that is refused with 403 makes the header and the pages ask again.
- `server.js` gives the cookies of its question about the admin to the page's response, so that a renewed or an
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
