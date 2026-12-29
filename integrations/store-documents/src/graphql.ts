// GraphQL's own text with types, from `schema.graphql`.
import { initGraphQLTada } from 'gql.tada';
import type { introspection } from './graphql-env.d.ts';

/** The fields of a fragment are in the answer itself. The scalars are typed as what they are in JSON. */
export const graphql = initGraphQLTada<{
  introspection: introspection;
  disableMasking: true;
  scalars: { Money: number; DateTime: string };
}>();
