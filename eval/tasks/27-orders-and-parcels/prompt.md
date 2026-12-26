Orders that are stored in a database, and the warehouse that hears of each of them.

`deps` is `{ ship(parcel: { order: number; sku: string }): Promise<void>, approve(order: { email: string; sku: string }): Promise<boolean> }`: the warehouse, which may reject for a while, and a check that is part of placing an order.

The database is PostgreSQL inside the process: PGlite (`@electric-sql/pglite`), in memory and new with every `build`, with Drizzle (`drizzle-orm`) in front of it. Make these tables when the app starts:

```sql
create table orders (
  id integer primary key generated always as identity,
  email text not null,
  sku text not null
);
create table parcels (
  order_id integer primary key references orders (id)
);
create table messages (
  id bigint primary key generated always as identity,
  message_id text not null,
  kind text not null,
  name text not null,
  payload text,
  options text not null,
  attempts integer not null default 0,
  tried boolean not null default false,
  created_at timestamptz not null default now(),
  due_at timestamptz not null default now()
);
```

- `POST /orders` takes `{ email, sku }`, an email address and a text that is not empty. In one transaction it inserts the order, writes the message for the warehouse and then asks `approve`. When that answers `false` the answer is `422`, and neither the order nor the message is there. Else it answers `202` with `{ id }`, without waiting for the warehouse.
- The message is stored in the table `messages`, in the same transaction as the order, so a crash between the two loses nothing. The framework has a feature that does this and that uses the columns of that table; use it. Nothing is sent before the commit.
- For the message a job calls `ship`, and when that has succeeded it inserts the order in `parcels`. When `ship` rejects, it is tried again: 5 times in all, 20 milliseconds after the first failure and each time after twice as long. A message can come twice; an order that is in `parcels` is not shipped again.
- `GET /orders` answers `[{ id, sku, shipped }]` in the order of the ids: `shipped` is whether it is in `parcels`. The email addresses are in no answer and no log line.
