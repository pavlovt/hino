// The one client for the store's GraphQL endpoint, and what a page does with an error of it.
import { createGraphqlClient, refusalOf, type Refusal } from 'hinojs/client';

export type { Refusal };

export const gql = createGraphqlClient({ path: '/api/graphql' });

/** What the store refused: of what an operation threw, or of the `errors` that one with `partial` gives. */
export const refused = refusalOf;

/** What is wrong with one value of a form. */
export const issueAt = (refusal: Pick<Refusal, 'issues'> | undefined, path: string) =>
  refusal?.issues.find((issue) => issue.path === path)?.message;
