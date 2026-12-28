# The store

The front end of a small shop: SvelteKit 3, with pages written in [BraceML](https://github.com/pavlovt/braceml). All data comes
from the GraphQL endpoint of [`store-api`](../store-api), a Hino app that runs inside SvelteKit's server. An upload of a photo
is a route beside the endpoint. This is an example and not a product: the payment provider is a fake, and the database is
PGlite in a folder.

## Run it

You need Node 22.17 or newer. From the folder `integrations`:

```powershell
pnpm install
pnpm --filter store dev      # builds store-api, then Vite on http://localhost:3000
pnpm --filter store build
pnpm --filter store start    # the built app
pnpm --filter store typecheck
```

`dev` and `start` read `.env.example`, then `.env` with your own values. With `DEVELOPMENT=true` an empty database is filled
with made-up rows, and GraphiQL is at `/api/graphiql`. The accounts of the seed are in
[`store-api/src/seed.ts`](../store-api/src/seed.ts): their passwords are public, so never use the setting on a real server.

| Variable | For |
| --- | --- |
| `BETTER_AUTH_SECRET` | signs the cookies; 32 characters or more |
| `APP_URL` | where a browser reaches the store |
| `ORIGIN` | the built app: without it a form sent over http is refused |
| `BODY_SIZE_LIMIT` | the built app: `6M`, since a photo may have 5 MB |
| `DATABASE_URL` | a PostgreSQL server; without it PGlite, in the folder `DATA_DIR` (`.data`) |
| `DEVELOPMENT` | the seed, the schema and GraphiQL |

## The operations, twice

The pages import their operations from `#lib/operations/`. There are two sets: typed objects of `hinojs/client`
(`src/lib/operations`, the default), and GraphQL text with gql.tada (`src/lib/operations-tada`). The variable chooses:

```powershell
$env:STORE_OPERATIONS = 'tada'    # unset, or 'objects', for the objects
pnpm --filter store typecheck
pnpm --filter store build
```

`pnpm --filter store check:graphql` checks the GraphQL text, and `generate:graphql` writes its types again.

## Tests

The back end has its tests in [`store-api/test`](../store-api/test). The pages are tested in a browser by
[`e2e/store.spec.ts`](../e2e/store.spec.ts): a purchase, a payment that fails and is made again, a voucher, the admin pages,
a change of stock, and the shop without JavaScript. Build first, then run `pnpm test:e2e:store`.

## What was found

[`TRIAL.md`](TRIAL.md) has what was tried with SvelteKit and BraceML, [`TYPES.md`](TYPES.md) the typed objects,
[`TADA.md`](TADA.md) gql.tada, and [`store-api/FOUND.md`](../store-api/FOUND.md) what Hino made hard.
