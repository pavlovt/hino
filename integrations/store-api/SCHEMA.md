# The schema of the store

The schema is in `src/type-defs.ts`, and each query and mutation of the pages is a file in `operations/`.
The services behind it are in `src/`, and the resolvers in `src/resolvers/`. [What the services
settled](#what-the-services-settled) and [What the endpoint settled](#what-the-endpoint-settled) say what building
them added to these rules.

To start the store alone, in this folder: `pnpm dev`. It needs no server beside it and no `.env`. The endpoint is
`http://localhost:4000/api/graphql`, and the page to try queries in is `/api/graphiql`. A front end calls `store()` of
`src/index.ts`, after `pnpm build`.

To check every operation against the schema, in this folder:

```sh
pnpm check:operations
```

It also prints the cost, the depth and the number of root fields of each operation, as `graphqlCost()` of
Hino measures them. The cost is for the variables in `scripts/samples.ts`. A file in `rejected/` is wrong on purpose, and the check
fails when it is not refused with the error that its first line names.

## Decisions

### What went wrong is in `errors`

A mutation that fails throws one of Hino's exceptions. The client reads it in `errors`, and there is no union
of a result and its errors in the schema. The reasons:

- `docs/graphql.md` says it so: a resolver throws what a handler throws, and a field that can fail is nullable.
- The store finds out how well that works on a form. This is one purpose of M49.
- A union for each mutation would be some fifteen more types, and an error that nobody planned would still be
  in `errors`. A page would have to read both.

So every mutation can be null, and so can each field of `Query` that looks something up. One field that fails
does not take the others with it.

The price: the schema does not say which errors there are, so no type can come from it. So the store
adds two extensions of its own to `code`, always the same:

| Extension | What it is | Example |
|---|---|---|
| `code` | Hino's own, by the status | `CONFLICT` |
| `reason` | which of several errors with this code | `SOLD_OUT` |
| `issues` | what is wrong on a form: the path from the argument, and a text | `[{ "path": "input.address.postcode", "message": "..." }]` |

The reasons that the pages need:

| Mutation | `code` | `reason` |
|---|---|---|
| any with a form | `UNPROCESSABLE` | none, but `issues` |
| `signUp` | `CONFLICT` | `EMAIL_TAKEN` |
| `signIn` | `UNAUTHENTICATED` | `WRONG_PASSWORD`, also for an email that is not known |
| `addToCart` | `CONFLICT` | `SOLD_OUT`, `CART_FULL` |
| `applyVoucher` | `NOT_FOUND`, `CONFLICT` | `NO_SUCH_VOUCHER`, `VOUCHER_USED` |
| `checkout` | `CONFLICT` | `CART_EMPTY`, `SOLD_OUT`, `TOTAL_CHANGED` |
| `checkout`, on `payment`, and `payOrder` | `UNPROCESSABLE` | `PAYMENT_REFUSED` |
| `payOrder`, `cancelOrder`, `shipOrder` | `CONFLICT` | `WRONG_STATE` |
| `addReview` | `FORBIDDEN`, `CONFLICT` | `NOT_BOUGHT`, `REVIEWED_BEFORE` |
| `createProduct`, `updateProduct`, `saveVariants` | `CONFLICT` | `SLUG_TAKEN`, `SKU_TAKEN` |
| `changeStock` | `CONFLICT` | `NOT_ENOUGH` |

A value of the wrong type is another case. GraphQL refuses the whole request with a `422`, there is no `data`,
and there are no `issues`. The page has to turn the text of a number field into a number first.

### The checkout can fail in half

`checkout` answers with `order` and `payment`. The order is stored first, and then the payment is started. When
the payment is refused, `order` is there, `payment` is null, and the error has the path
`["checkout", "payment"]`. The cart is empty then and the order waits. Its page has a form for `payOrder`.

`SaveProduct` fails in half in another way: it has two mutations in one operation, and the first stays done.

The payment is faked. `paymentToken` stands for what the form of a provider gives: `pays` is paid a moment
later, `fails` starts and then fails, and `refused` is refused at once. The state is `OPEN` until then, so the
page of the order asks again. It does so by running its load again, with `OrderDetails`. There was an operation
`OrderState` for the state alone, and no page called it: a page asks again only through a load or a form action,
and the load of this page reads the whole order. So it was removed.

`expectedTotal` is the total that the customer saw. If a price has changed since, nothing is ordered.

### Who the caller is

The catalogue is for everybody, and there is one endpoint. So its guard lets everybody in, and only finds out
who it is. `viewer` is null without a sign-in, and that is no error, since the header asks for it on each page.

`Product.viewerCanReview` depends on the caller too, so no loader that callers share reads it. It asks the service
for each product, with the check that `addReview` makes, so a card in a list does not ask for it.

- **The account.** `signIn` and `signUp` set the cookie of the session, `signOut` removes it. They are mutations
  and not routes, since `signIn` also joins the cart and answers with it. One request can hold several tries
  under several names, so the resolver has to count the tries.
- **The cart without a sign-in.** The first `addToCart` makes a cart and sets a second cookie, with a long random
  token. The cookie is `HttpOnly`, `Secure` and `SameSite=Lax`, and stays for 30 days. The database keeps a hash
  of the token. The cart has no id in the schema and no mutation takes one, so nobody can ask for the cart of
  somebody else. The id of a line is looked up in the cart of the caller only.
- **The sign-in joins them.** Lines of the same variant are added up, but not over the stock. A voucher is taken
  over when the cart of the account has none. Then the cart of the cookie is deleted, and so is the cookie.
  After `signOut` the cart stays with the account.
- **The checkout needs an account.** Without one it is `UNAUTHENTICATED`, and the page sends the caller to the
  sign-in.
- **The admin.** What an admin reads is under one field, `Query.admin`, so it is checked in one place. Its
  mutations are fields of `Mutation`, since only those run one after the other. One class has all of them, and the
  guard for the role is on the class, so a new one is guarded too.
  An order of somebody else is `NOT_FOUND` for a customer.

### Money and time

`Money` is a whole number of cents, as in `examples/shop`. There is one currency, `Query.currency`. `DateTime`
is ISO 8601 text in UTC. `buildSchema` makes scalars that take every value, so `src/scalars.ts` gives both their
own functions. An amount from a client is a whole number of 2147483647 at most, which is what a column holds.

### Lists by cursor

A list that can be long is a page: `{ items, next, total }`. `next` is text that the client does not look into:
the values that the list is sorted by and the id of the last item. It goes back as `after`. Where a list has
several orders, the cursor names the order too, and one of another order is a `BAD_REQUEST`. The reviews have one
order, so their pages are those of `paginate()` of Hino. A row that is added or removed does not move the next
page, as it does with page numbers. There is no way back, only the browser's own.

It is not the connection of Relay (`edges`, `node`, `pageInfo`): no page needs a cursor for each item.

`first: 0` is allowed. It is how a page asks for `total` alone.

### How long each list can be

These are in `src/list-sizes.ts`, for the option `cost`. `first` has a default in the schema and a largest value:

| List | Default | Most | Why |
|---|---|---|---|
| `Query.products`, `Category.products` | 24 | 48 | a grid of 2, 3 or 4 columns is full with both |
| `Query.suggestions` | 6 | 10 | what fits under a search box |
| `Product.reviews` | 5 | 20 | long texts, and each has an author |
| `Product.related` | 4 | 8 | one row or two |
| `Viewer.orders` | 10 | 20 | each order has its items |
| `Admin.products`, `Admin.orders` | 20 | 50 | an admin works through long lists |

The other lists have no `first`. The store itself must not let them get longer, or the cost is counted too low:

| List | Most |
|---|---|
| `Query.categories`, `Category.children` | 12 |
| `Product.photos` | 8 |
| `Product.variants` | 20 |
| `Variant.options`, `OrderItem.options` | 3 |
| `Cart.lines`, `Order.items` | 30 |
| `Order.history` | 4 |
| `Mutation.changeStock` | 50 |
| `Subscription.stockChanged` | 20 |

### The limits of a query

They are in `limits` of `src/list-sizes.ts`. The check fails when an operation needs more.

| Limit | Set to | The most that an operation needs |
|---|---|---|
| `maxDepth` | 6 | 6: `CartDetails`, `AdminOrder`, `OrderDetails` |
| `maxRootFields` | 4 | 4: `Layout` |
| `cost` | 1800 | 1725: `AdminProducts`, with 20 products of 20 variants each. The next is `Home` with 701 |

## What the services settled

The first half of step 5 built the services. The schema itself did not change. These points were open, or could not
be built as they are written above:

- **Sign-in from a resolver works.** `auth.api.signInEmail({ body, headers, returnHeaders: true })` of better-auth
  gives the cookies as headers. The resolver sends each with
  `c.header('set-cookie', value, { append: true })`, and the next request is signed in. The same goes for the
  sign-up and the sign-out. Tried through `hinojs/graphql` 0.53.2.
- **better-auth's rate limit does not apply there.** It counts requests to better-auth's own routes only. So
  `AccountService` counts the tries itself: 5 in a minute for one email from one address, and 20 from one address.
  More is `TOO_MANY_REQUESTS`. The resolver has to give it `clientAddress(c)`: without it all callers share one count.
- **`applyVoucher` on an empty cart** is `CONFLICT` with `CART_EMPTY`, which the table has for `checkout` only. There is
  no cart that could keep the voucher.
- **A cart has 29 products at most**, not 30: `Cart.lines` has 30 at most, and the voucher is one of them.
- **Joining does not make a line smaller.** The sum is not over the stock. But when one of the two lines was over
  it before, the larger one stays and shows its `problem`. What has no room in the cart is left out.
- **`changeCart` takes a quantity over the stock**, up to 999, and the line has a `problem`. The form sends every line,
  and one that has run out must not stop the others.
- **`payOrder` and `cancelOrder` are `WRONG_STATE` also while a payment is `OPEN`**, or an order could be paid twice, or
  paid and cancelled. After 15 minutes an open payment counts as failed.
- **A payment that is refused at once leaves no payment**, so `Order.payment` is the one before it, or null.
- **A voucher that others have used up** is no line of the cart any more. The checkout then says `TOTAL_CHANGED`.
- **A product that is not published any more** is `SOLD_OUT` in a cart, and null in `OrderItem.product`.
- **The stock of a product** in `Admin.products` is the sum of its variants. `text` finds a SKU too.
- **The price filter** looks at `priceFrom`, which is what the card shows.
- **An account that has ordered cannot be removed**, since `Order.customer` is never null.

## What the endpoint settled

- **Every field at the start says who may ask for it.** With `requireGuards` the app does not start while a field of
  `Query`, `Mutation` or `Subscription` has neither a guard nor `@Public()`. A test has the list.

  | Guard | Fields | Without it |
  |---|---|---|
  | `RolesGuard` with `ADMIN` | `Query.admin`, all of `Admin`, the six mutations of the admin, `Variant.supplierPrice` | `UNAUTHENTICATED` for a guest, `FORBIDDEN` for a customer |
  | `SignedIn` | `checkout`, `payOrder`, `cancelOrder`, `addReview` | `UNAUTHENTICATED` |
  | none | everything else | |

- **`Variant.supplierPrice`** is null with an error for who is no admin, and the rest of the product is answered. There is
  one error for each variant. Only the seed writes it: `VariantInput` does not have it.
- **`viewer.order` and `admin.order` are `NOT_FOUND`** for an order that is not there. `product`, `category` and
  `admin.product` are null without an error.
- **Two mutations of one operation** see what the other has done: a cart that was made, an account that was entered. A
  field with a guard does not. After `signUp`, a `checkout` in the same operation is still `UNAUTHENTICATED`.
- **`Product.reviews` and `Product.related` are read one by one** for each product. No page asks for them in a list of
  products.
- **A mail is printed** for each order, by a queue in the memory.

### The photos

Two plain routes are beside the endpoint:

- `POST /api/products/:id/photos`, for an admin: a form with `alt`, and behind it `photo`, a PNG or a JPEG of 5 MB at
  most. It answers `201` with the photo. The type and the size in pixels are read from the content. A ninth photo is a
  `409` with `TOO_MANY_PHOTOS`. The errors are problem documents, and not those of GraphQL.
- `GET /api/photos/:id`, for everybody. This is `Photo.url`.

`removePhoto` removes the file too. The files are in `DATA_DIR/files`, which `integrations/.gitignore` leaves out.

### The stock, while a page is open

`Subscription.stockChanged(productId)` answers with all variants of the product: at once, and again after each checkout,
cancelled order or `changeStock` that has changed one of them. It is sent after the transaction, so never for one that was
taken back.

What a client misses during a gap: the states in between. The first event after it connects again is the stock as it
is then, so the page is right again and needs no argument that says from where. What it cannot know is that a
product was sold out and came back meanwhile.

The events are sent inside one process. With several instances, `events()` needs a `transport`. When the product is taken out
of the store, the stream ends at the next change with `NOT_FOUND`.

### What the front end has to do

- **Pass on the address of the visitor.** Inside SvelteKit the app is called with a `Request` alone, and then
  `clientAddress(c)` is `undefined`. All visitors share one count: 20 sign-ins in a minute, and 100 open streams, for the
  whole store. See FOUND.md, "The address of the visitor".
- **Pass on `DEVELOPMENT`** in development only. It opens the schema and GraphiQL, and fills an empty database with accounts whose
  passwords are in the repository.
- **Set `APP_URL`** to the address of the front end.

## The operations

A fragment is written again in each file that uses it. The check fails when two of the same name differ.

| Operation | Page | The case that it covers |
|---|---|---|
| `Layout` | every page | four root fields, and a `viewer` and a `cart` that can be null |
| `Home` | the home page | one field under two names, a list by cursor inside a list, an input object written in the query |
| `Catalogue` | the catalogue, a category | an input object and an enum as variables, `@include` and `@skip` on fields, a fragment in a fragment, a nullable variable with a default where the schema wants a value |
| `Suggestions` | the search box | a union with `__typename`, and two names for a field that can be null in one type only |
| `ProductDetails` | a product | several lists under one object, the same fragment in two places, `Float`, `DateTime` |
| `ProductReviews` | a product, more reviews | nullable variables without a default, where the schema has one. They must be left out: null is refused |
| `CartDetails` | the cart | an interface with an inline fragment for each type, and an enum that can be null |
| `CheckoutDetails` | the checkout | a named fragment on the interface, one type without a fragment, and one list asked for twice |
| `Orders` | the orders of the account | a list of an enum that can be null, a list by cursor under the caller |
| `OrderDetails` | an order of the account | null on four levels, a fragment in a fragment |
| `Account` | the account | who is signed in, without the cart that the checkout asks for |
| `AdminProducts` | the admin's products | `Int`, `Boolean` and `String` that can be null, and the highest cost |
| `AdminProduct` | the admin's form for a product | `@include` on a field that needs a variable, a default for an `ID!`, a field with a guard of its own |
| `AdminOrders` | the admin's orders | one field three times, `first: 0`, one value where a list is wanted, a list with a default |
| `AdminOrder` | an order for the admin | a shared fragment with more fields beside it |
| `SignUp` | a new account | an input object with plain values |
| `SignIn` | the sign-in | plain variables, and a part of the answer that can be null without an error |
| `SignOut` | the header | no variables, and a plain value as the answer |
| `AddToCart` | a product | a default that can be left out, an item of a list that can be `{}` |
| `ChangeCart` | the cart | a list of input objects |
| `ApplyVoucher` | the cart | a type of which only `__typename` is asked for |
| `Checkout` | the checkout | one field of two that can fail, an input object in another, a `Money` as input |
| `PayOrder` | an order of the account | the changed object comes back |
| `CancelOrder` | an order of the account | the changed object, through a fragment that `ShipOrder` has too |
| `AddReview` | a product | from the new object back to the one that it changed |
| `CreateProduct` | the admin's new product | lists of input objects in lists of input objects, defaults inside input objects |
| `SaveProduct` | the admin's form for a product | two mutations under names of their own, `@include` on one, null against left out |
| `RemovePhoto` | the admin's form for a product | the changed object with a list |
| `ChangeStock` | the admin's products | an answer that is a list and can be null |
| `ShipOrder` | an order for the admin | a mutation for one role |
| `StockChanged` | a product, while it is open | a subscription |

`Catalogue` had a variable `nextPage`, to ask for the cards of a next page alone. No page used it and it was
removed: the 'More' link of a list opens a whole page, also without JavaScript, and that page needs the heading of
the category and the number of products again.

A photo is not uploaded by a mutation, but by [a plain route](#the-photos). The page then asks for the product again.
