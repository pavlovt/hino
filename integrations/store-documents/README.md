# The documents of the store's queries

GraphQL's own text for [`store-api`](../store-api), typed by [gql.tada](https://gql-tada.0no.co), for the
front ends of the store to share: `import { CartDetails } from 'store-documents/cart'`. The mutations of
the cart and of an order select the same fields as their queries, so that an answer can be written where
the query's answer is kept. [`store`](../store), the SvelteKit app, has operations of its own.

It has no build: the front end compiles its TypeScript.

`src/schema.graphql` is written by `pnpm --filter store-api write:types`, and `src/graphql-env.d.ts` is made
from it with `pnpm --filter store-documents generate:graphql`. Both are checked in.
