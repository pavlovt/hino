# The store with Angular

The store in Angular 22 with [re-runes](https://pavlovt.github.io/projects/re-runes/): the same pages as
[`store-react`](../store-react), which is its model, with the admin. It fetches in the browser, from the
GraphQL endpoint of [`store-api`](../store-api), with `createGraphqlClient` of `hinojs/client` and the
documents of [`store-documents`](../store-documents). The styles are those of `store-react`.

- A query is a `resource`, a mutation a function in [`src/app/store/actions.ts`](src/app/store/actions.ts) or
  [`src/app/store/admin-actions.ts`](src/app/store/admin-actions.ts). The groups and what each mutation drops
  are those of [`store-react`](../store-react/README.md#what-each-mutation-drops).
- State is in rune fields of the classes in `*.rune.ts` and of the components. No service and no Angular
  Router: the address is a rune field, as in React, so that an action goes to a page and then clears what
  belongs to the old one.
- A resource made outside a component is followed for ever once it has been read, so leaving a page does not
  drop it. The home page, the cart, the checkout and the account therefore have a source that is empty on
  other pages ([`shop.rune.ts`](src/app/store/shop.rune.ts)): coming back asks again, and `clear()` asks for
  nothing that is not shown.
- A component is destroyed after the next page has begun to ask, so the router says when the page of an order
  is left.
- Angular renders in a later task, so away and back again before it would keep the component, with what was typed.
  The router renders after each change of the address.
- Where React makes a new element by its `key`, the templates use `@for (x of [value]; track x)`.
- A page of the admin is in an `<ng-template>`: what is projected by `<ng-content>` would be made before there
  is an answer.
- `server.js` asks the API who may see `/admin`, so that the page of a customer has the status 403, and passes
  on the cookies of that answer.
- A document that the browser restores from its back/forward cache drops what was kept of the visitor, and a
  change of the admin that is refused with a 403 makes the pages of the admin ask again.
- A changed role is another visitor, as in `store-react`.

## Run it

In `integrations`, after `pnpm install`:

```powershell
pnpm --filter store-angular dev:api  # the API on port 4000
pnpm --filter store-angular dev      # the store on http://localhost:3000, in a second terminal
```

As in production, one process with the built app:

```powershell
pnpm --filter store-angular build
pnpm --filter store-angular start    # http://localhost:3000
```

The settings are in `.env.example`; put your own in `.env`, with a secret of your own.

The browser tests are `pnpm test:e2e:store`, after `pnpm build`: [`e2e/store.spec.ts`](../e2e/store.spec.ts),
without its test for a browser that has no JavaScript, [`e2e/store-back.spec.ts`](../e2e/store-back.spec.ts), and
those that the stores which fetch in the browser share: [`e2e/store-react`](../e2e/store-react) for the requests,
the live stock, the admin's forms and what is kept after a sign-out, and [`e2e/store-spa`](../e2e/store-spa) for
the session's cookie. The tests of Back need a browser that keeps the page: they are skipped without
`BROWSER_CHANNEL`.
