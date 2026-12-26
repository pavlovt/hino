# Example: a shop

A JSON API as a project of its own size: products, orders and payment. The small examples show one
feature each. This one shows how they work together, and where each of them belongs.

```powershell
npx tsx main.ts
```

That is all it needs: the database is PostgreSQL inside the process (PGlite), and the queue, the cache and
the files are in memory. It has three products, prints an admin with a new password, and serves
`http://localhost:3000/docs`. A payment is made by itself one second after it was started, and the mail
is printed.

**To try it on real servers**, set `DATABASE_URL`, `REDIS_URL`, `SMTP_URL` and `FILES_DIR`, and
`PAYMENTS=fake`, without which a shop with a real database refuses payments that take no money. Apply the
migrations first with `pnpm exec drizzle-kit migrate`. In a clone of Hino, run `pnpm build` before that:
`schema.ts` imports `hinojs/outbox`, and Drizzle Kit looks for the built package.

**In production**, set `NODE_ENV=production`: every check of the settings depends on it. The app then
listens on all addresses, and does not start without a payment provider of yours and all of these:

| Variable                                |                                                                                                                                                                                   |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `REDIS_URL`, `SMTP_URL` | the servers. A mail server that is not on this machine needs TLS                                                                                                                  |
| `FILES_DIR`                             | the photos: a folder that all instances share                                                                                                                                     |
| `JWT_SECRET`                            | at least 32 random characters                                                                                                                                                     |
| `PAYMENT_WEBHOOK_SECRET`                | `whsec_…`, from the provider                                                                                                                                                      |
| `TRUST_PROXY`                           | how many proxies are in front of the app, `0` for none. With a wrong `0` all people have the address of the proxy: one who tries passwords uses up the sign-in limit of everybody |

## The map

| File                                 | What it is                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------- |
| `app.ts`                             | the options of the app: controllers, plugins, and what holds for every route          |
| `main.ts`                            | starts it                                                                             |
| `config.ts`                          | the environment, and what production cannot start without                             |
| `adapters.ts`                        | memory or real servers, by the environment. The payment provider is named here        |
| `access.ts`                          | who may do what: the claims of a token, and the one rule                              |
| `schema.ts`, `migrations/`           | the tables. The migrations are written by Drizzle Kit, never by hand                  |
| `database.ts`                        | the connection and the `Repository` base class                                        |
| `validation.ts`                      | schemas that several domains use: an id, a text, a price                              |
| `accounts/`                          | registration, sign-in, passwords                                                      |
| `products/`                          | the catalogue with its cache, the stock, photos                                       |
| `orders/`                            | placing and cancelling, the way from an `:id` to an order, the job for abandoned ones |
| `payments/`                          | starting a payment, the webhook, the provider and a fake of it                        |
| `seed.ts`, `commands.ts`, `tasks.ts` | work from the command line                                                            |
| `client.ts`                          | the typed client                                                                      |
| `testing.ts`                         | the shop for a test, with users, products and webhooks                                |

A controller knows HTTP: schemas, permissions, statuses. A service knows the rules and the database, and
no request. The tests of a domain are in its folder, and `app.test.ts` has what goes through all of them.

## One request through the app: `POST /orders`

1. `requestId()` gives it an id and `secureHeaders()` its headers (`app.ts`, `middleware`).
2. `SignedIn` reads the token, or answers `401`. `@Permission('order', 'place')` asks the rule in
   `access.ts`. The rate limit counts the caller.
3. `@Idempotent()` looks at the key. If the request came before, the kept answer goes back here.
4. The `body` schema checks the items, or answers `400`. A price in the body is dropped.
5. `OrderController.place` calls `OrderService.place`, which opens a transaction.
6. `ProductService.take` takes each product out of the stock, and its row says the price. One that is
   short is a `409`, and the transaction gives back the others.
7. The order and its items are stored. After the commit the cached products are dropped.
8. The `response` schema lets through what is in it, and the access log has one line, with no names in it.

A payment goes on from there: `POST /orders/:id/payments` returns the provider's page. The provider calls
`POST /webhooks/payments`, `PaymentService.settle` marks the order as paid and stores the mail in the same
transaction, and the outbox gives it to the queue, which sends it.

## How do I add a …

**A field of a product.** The column in `schema.ts`, then `pnpm exec drizzle-kit generate --name=what_changed`
in this folder. Then `fields` and `Product` in `products/products.controller.ts`, and `Changes` in the service.

**A route on an order.** In `orders/orders.controller.ts`, with `...byId` in its schemas. The action goes
into `Can` in `access.ts`, which does not compile until `permits` says who may, and `@Permission('order', …)` on the route. Take the order from
`OrderAccess.find(c, id, action)` and from nowhere else: the decorator does not know which order it is. The
test in `app.test.ts` calls every `:id` route as a stranger, and counts them, so it asks you to look.

**A domain, such as reviews.** A folder with a service (`extends Repository('reviews')`) and a controller.
The table and its relations in `schema.ts`, the controller in `app.ts`, the resource and its rule in `access.ts`, and
the controller in `client.ts`.

**A mail.** `this.mailer.send({ … }, { outbox: this.outbox })` inside a `transaction()`, as in
`OrderService.markPaid`.

**A scheduled job.** A class with `@Cron()` as `orders/abandoned.ts`, listed in `providers` in `app.ts`,
because nothing injects it. Make it safe to run on two instances at once, or give it `{ lock: true }`.

**A command.** In `commands.ts`. Run it with `npx tsx tasks.ts <name>`; it needs `DATABASE_URL`.

**A setting.** In `config.ts`, and in `NEEDED_IN_PRODUCTION` if the shop must not run without it.

**The payment provider.** A class that extends `PaymentProvider`, named in `adapters.ts` in the place of
`FakePayments`, with `start()` and `end()`. Until then the app refuses to start with `NODE_ENV=production`. If your provider does not
sign by Standard Webhooks, give `webhookSignature()` its `scheme`, and change the `event` schema.

## Before you copy it

- **What keeps the money right:** the price comes from the row, `take()` checks the stock in the
  statement that writes it, the row of the order is locked before its status is looked at, and a payment
  has one id that the provider knows as its idempotency key.
- **A customer who leaves keeps nothing.** After an hour the job in `orders/abandoned.ts` asks the provider
  to end the payments that are still open, and then cancels the orders. While the provider does not
  answer, the order waits: it may have the money.
- **Most tests run on PGlite, which has one connection.** `servers.test.ts` has what needs more: 50 orders
  at once, two instances, and a payment against a cancellation. It runs with `POSTGRES_URL` and `REDIS_URL`.
- **A role is as old as its token.** An admin who is made a customer has the old rights until the token
  ends, one hour at most. If that is too long, read the role from the database in `permits`.
- **Accounts are the least that works.** There is no confirmation of an email, no new password and no
  sign-out: a token is good for an hour. For these take [better-auth](../better-auth/README.md).
- **Money for an order that waits for none**, such as one that was cancelled in the same moment, is an
  error in the log, "refund it". Alert on it.

Not here, since it would be here only to be here: pages, WebSockets, streams, translations and MCP
([helpdesk](../helpdesk/README.md) has them), events, locks, API versions, and traces.
