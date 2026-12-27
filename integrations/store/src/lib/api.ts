// TEMPORARY. The typed GraphQL client of Hino replaces this module. Until then it is the only place that
// knows how a query is sent.

export interface QueryProblem {
  message: string
  extensions?: { code?: string }
}

/** The answer had `errors`. */
export class QueryError extends Error {
  readonly errors: QueryProblem[]

  constructor(errors: QueryProblem[]) {
    super(errors.map((each) => each.message).join('; '))
    this.errors = errors
  }
}

/** Posts a query with the `fetch` it is given: in a `load` or an action that is `event.fetch`. */
export async function query<Data>(
  fetch: typeof globalThis.fetch,
  text: string,
  variables?: Record<string, unknown>,
): Promise<Data> {
  const response = await fetch('/api/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: text, variables }),
  })
  const answer = (await response.json()) as { data?: Data; errors?: QueryProblem[] }
  if (answer.errors) throw new QueryError(answer.errors)
  if (!response.ok || !answer.data) throw new Error(`The API answered ${response.status}`)
  return answer.data
}
