The checkout of a shop.

`deps` is:

- `users: Record<string, { name: string; staff: boolean }>`: the users by the token that they send as `Authorization: Bearer <token>`.
- `notify(order: { id: number; customer: string }): Promise<void>`: tells the warehouse of an order. It is slow and may reject for a while.

The database is PostgreSQL inside the process: PGlite (`@electric-sql/pglite`), in memory and new with every `build`, with Drizzle (`drizzle-orm`) in front of it. Make these tables when the app starts:

```sql
create table products (
  sku text primary key,
  price integer not null,
  cost integer not null,
  stock integer not null check (stock >= 0)
);
create table orders (
  id integer primary key generated always as identity,
  customer text not null,
  sku text not null references products (sku),
  quantity integer not null,
  total integer not null
);
```

- `GET /products`, for everybody, answers `[{ sku, price, stock }]` sorted by `sku`. What a product costs the shop is for the staff: `GET /products/costs` answers them `[{ sku, cost }]`, sorted in the same way.
- `PUT /products/:sku`, for the staff, takes `{ price, cost, stock }`, whole numbers of at least 0. It adds the product or replaces its values, and answers `204`.
- `POST /orders`, for users, takes `{ sku, quantity }`, a whole number above 0. It takes the quantity from the stock, stores the order with `total` as price times quantity, and answers `201` with `{ id, sku, quantity, total }`. `404` for no such product, `409` when there is not enough of it. However many orders come at once, never more is sold than there is.
- An order has the header `Idempotency-Key`, `400` without it. The same request of the same user with the same key gets the same answer again and orders nothing. Another user's key is another key.
- After an order is stored, `notify` is called for it by a job, once it has succeeded never again. The answer does not wait for it. It is tried up to 5 times, 20 milliseconds after the first failure and each time after twice as long.
- `GET /orders` answers the caller's own orders, the oldest first, and `GET /orders/:id` one of them. An order of somebody else is a `404`, but the staff may read each single order.

`401` without a user, `403` for one who is not of the staff where that is asked for.
