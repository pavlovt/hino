// The one client for the store's GraphQL endpoint, and what a page does with an error of it.
import { createGraphqlClient, GraphqlError, type GraphqlFault } from 'hinojs/client';

export const gql = createGraphqlClient({ path: '/api/graphql' });

/** What a form or a page shows of an error. */
export interface Refusal {
  status: number;
  message: string;
  /** Why, as SCHEMA.md of `store-api` lists it: `PAYMENT_REFUSED`. */
  reason?: string;
  /** One for each value that is not right. `path` starts at the argument: `input.address.postcode`. */
  issues: { path: string; message: string }[];
}

/** What the store refused, by its first error. Undefined when the fault is the server's. */
export function refusedBy([fault]: readonly GraphqlFault[]): Refusal | undefined {
  const { status, reason, issues = [] } = (fault?.extensions ?? {}) as Partial<Refusal>;
  if (!fault || status === undefined || status < 400 || status >= 500) return undefined;
  return { status, message: fault.message, reason, issues };
}

/** The same for what an operation threw. */
export const refused = (thrown: unknown): Refusal | undefined =>
  thrown instanceof GraphqlError ? refusedBy(thrown.errors) : undefined;

/** What the route for uploads refused: a problem document, not an answer of GraphQL. */
export async function refusedUpload(response: Response): Promise<Refusal> {
  const problem = await response.json().catch(() => ({}));
  const message = String(problem.detail ?? problem.title ?? 'The photo was not accepted');
  return { status: response.status, message, issues: problem.issues ?? [] };
}

/** What is wrong with one value of a form. */
export const issueAt = (refusal: Refusal | undefined, path: string) =>
  refusal?.issues.find((issue) => issue.path === path)?.message;
