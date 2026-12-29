# What the stores that fetch in the browser share

The queries, the mutations and the address of [`store-react`](../store-react), [`store-vue`](../store-vue) and
[`store-angular`](../store-angular), written once with [re-runes](https://pavlovt.github.io/projects/re-runes/). The
files import the runes from `@re-runes/core/runes`, and each store compiles them with the package of its own
framework, as if that name were written there. There is no build here, and no component.

- A query is a `resource`, with the variables as its source. There is no second cache.
- A resource asks only while its page is open. One without variables says so with `when`, in
  [`src/shop.rune.ts`](src/shop.rune.ts), and the others with a source that is `undefined` on other pages.
- A mutation is a function in [`src/actions.ts`](src/actions.ts), or in [`src/admin-actions.ts`](src/admin-actions.ts),
  which says what it made old. What becomes old together is a group in [`src/groups.ts`](src/groups.ts).
- A mutation of the visitor begins with `visitor.begin()`, so that its answer is not written over that of a newer one,
  nor shown to the next visitor.
- The group `visitor` is cleared at a sign-in and a sign-out, so that nothing of one visitor is left for the next. Its
  option `tabs` clears it in the other tabs too, and in a page that Back shows as the browser kept it.
- The queries of one visitor ask who that is as well. When a session has ended or changed where no tab hears of it,
  their answer says so, and what was kept of the last visitor goes. A changed role is another visitor too.
- What the store refused is read with `refusalOf()` and `refusalIn()` of `hinojs/client`. An answer of 500 to an upload
  is no refusal: the form says that something went wrong.
- The subscription `stockChanged` feeds `update()` of the product's resource.
- `Router.render` and `Router.onLeave` are there for Angular, which renders in a later task.

## What each mutation drops

`set` writes the answer, `invalidate` asks again (now if it is on the screen, else when it is opened), and
`clear` forgets. The groups are `visitor` (cart, checkout, account, orders, a product, all of the admin),
`products` (home, lists, search and suggestions, a product and its reviews, the admin's products) and
`orderLists` (of the account and of the admin). The header is in `visitor`, and is written right after a `clear`.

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

The tests are those of the three stores: `pnpm test:e2e:store`.
