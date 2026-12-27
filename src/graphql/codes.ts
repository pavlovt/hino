// Without imports: `hinojs/client` has this type too, and must not reach a file that imports `graphql`.

/** What `extensions.code` of an error is, unless the application gave it one of its own. */
export type GraphqlCode =
  | 'BAD_REQUEST'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'UNPROCESSABLE'
  | 'TOO_MANY_REQUESTS'
  | 'INTERNAL'
  | 'TOO_DEEP'
  | 'TOO_MANY_FIELDS'
  | 'TOO_LARGE'
  | 'INTROSPECTION'
  | 'COST'
  | 'ARGUMENT_TOO_LARGE'
  | 'UNAVAILABLE'
