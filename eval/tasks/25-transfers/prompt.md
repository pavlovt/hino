Money that moves between accounts.

The database is PostgreSQL inside the process: PGlite (`@electric-sql/pglite`), in memory and new with every `build`, with Drizzle (`drizzle-orm`) in front of it. Make these tables when the app starts:

```sql
create table accounts (
  id integer primary key generated always as identity,
  owner text not null,
  balance integer not null
);
create table transfers (
  id integer primary key generated always as identity,
  from_account integer not null references accounts (id),
  to_account integer not null references accounts (id),
  amount integer not null
);
```

- `POST /accounts` takes `{ owner, balance }`, a text that is not empty and a whole number of at least 0, and answers `201` with `{ id, owner, balance }`.
- `GET /accounts/:id` answers the account, or `404`.
- `POST /transfers` takes `{ from, to, amount }`: the ids of two different accounts, and a whole number above 0. It takes the amount from the one, adds it to the other, stores a row in `transfers`, and answers `201` with `{ id, from, to, amount }`. When an account does not exist the answer is `404`, when there is not enough money `409`, and then nothing has changed, not even for a moment that somebody else could see.
- `GET /accounts/:id/transfers` answers the transfers that an account was part of, in the order they were made, each as `{ id, from, to, amount }`; `404` for no account.

Many transfers run at the same moment, also between the same accounts in both directions. No money is lost or made, no balance is ever below 0, and every transfer for which there is enough money succeeds.
