# The back end of the store

A Hino app with one GraphQL endpoint: catalogue, cart, checkout, orders, accounts with better-auth, and an admin. Photos are
uploaded by a route with `hinojs/upload`. The front end is [`store`](../store), which mounts this app in SvelteKit's server.
It is an example and not a product: the payment provider is a fake, the mails are printed, and without `DATABASE_URL` the
database is PGlite in the folder `.data`. Queues, events and the count of sign-in tries are in the memory of one process.

## Run it

From the folder `integrations`:

```powershell
pnpm install
pnpm --filter store-api dev     # this app alone, on http://localhost:4000
pnpm --filter store-api test
pnpm --filter store-api typecheck
```

`dev` reads `.env.example`, then `.env`. The variables are in [`src/config.ts`](src/config.ts). With the front end, start
[`store`](../store/README.md) in its place.

## Where to look

| File | What it has |
| --- | --- |
| [`src/type-defs.ts`](src/type-defs.ts) | the schema; [`SCHEMA.md`](SCHEMA.md) says why it is so |
| [`src/resolvers`](src/resolvers) | the resolver classes, with their guards |
| [`src/rows.ts`](src/rows.ts) | the loaders |
| [`src/list-sizes.ts`](src/list-sizes.ts) | the limits and the cost of a query |
| [`test`](test) | tests of the back end, also of both sets of the front end's operations |
| [`FOUND.md`](FOUND.md) | what Hino made hard while this was built |
