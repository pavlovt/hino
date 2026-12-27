import {
  type ASTNode,
  BREAK,
  type DocumentNode,
  type FieldNode,
  GraphQLError,
  type GraphQLFormattedError,
  type GraphQLSchema,
  Kind,
  TypeInfo,
  visit,
  visitWithTypeInfo,
} from 'graphql'
import type { Context } from 'hono'
import type { App } from '../app.js'
import { HttpException, titleFor } from '../http/exceptions.js'
import { type LogFields, Logger } from '../logger.js'
import { isOnPurpose } from './purpose.js'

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

const CODES: Record<number, GraphqlCode> = {
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE',
  429: 'TOO_MANY_REQUESTS',
}

const INTERNAL = { message: 'Internal error', extensions: { code: 'INTERNAL' satisfies GraphqlCode } }

/** The innermost cause that is no `GraphQLError`: what a scalar of the application threw. */
function foreignIn(error: GraphQLError): unknown {
  let cause: unknown = error
  while (cause instanceof GraphQLError) cause = cause.originalError
  return cause
}

/**
 * What a scalar threw for a value of the client, when its message is in the error and nobody meant it for the
 * client. One of Hino's exceptions below 500 is meant for the client, as everywhere.
 */
export function hiddenIn(error: GraphQLError): { cause: unknown; text: string } | undefined {
  const cause = foreignIn(error)
  if (cause instanceof HttpException && cause.status < 500) return undefined
  const text = (cause as { message?: unknown } | null | undefined)?.message
  return typeof text === 'string' && text !== '' && error.message.includes(text) ? { cause, text } : undefined
}

export type Refusal = GraphQLFormattedError & { extensions: { code: string } }

/** An error of a query that did not run, with a code: its own, or `BAD_REQUEST`. */
export function refusalOf(error: GraphQLError): Refusal {
  const hidden = hiddenIn(error)
  if (hidden) {
    // GraphQL puts its own sentence in front: which value it was, and which type was expected.
    const own = error.message.endsWith(hidden.text) ? error.message.slice(0, -hidden.text.length) : ''
    return {
      message: own.replace(/[;\s]+$/, '') || 'A value has the wrong type',
      ...(error.locations ? { locations: error.locations } : {}),
      extensions: { code: 'BAD_REQUEST' satisfies GraphqlCode },
    }
  }
  const { extensions, ...rest } = error.toJSON()
  const code = extensions?.code
  return {
    ...rest,
    extensions: {
      ...extensions,
      code: typeof code === 'string' ? code : ('BAD_REQUEST' satisfies GraphqlCode),
    },
  }
}

/** So many lines are written for the failed fields of one request: a list has a thousand rows. */
const MOST_LINES = 10

/** Writes the first warnings and errors of a request, and counts the rest. */
class FirstLines extends Logger {
  readonly #target: Logger
  readonly #count: { written: number; more: number }

  constructor(target: Logger, count: { written: number; more: number }) {
    super()
    this.#target = target
    this.#count = count
  }

  /** The target's own child, which a logging library may make in its own way. All count together. */
  override child(fields: LogFields): Logger {
    return new FirstLines(this.#target.child(fields), this.#count)
  }

  /** The target is the logger of the request already. */
  override forRequest(): Logger {
    return this
  }

  debug(message: string, fields?: LogFields): void {
    this.#target.debug(message, fields)
  }

  info(message: string, fields?: LogFields): void {
    this.#target.info(message, fields)
  }

  warn(message: string, fields?: LogFields): void {
    if (this.#counts()) this.#target.warn(message, fields)
  }

  error(message: string, fields?: LogFields): void {
    if (this.#counts()) this.#target.error(message, fields)
  }

  #counts(): boolean {
    if (this.#count.written === MOST_LINES) {
      this.#count.more++
      return false
    }
    this.#count.written++
    return true
  }
}

/** What was thrown: GraphQL puts a value that is no error into one of its own. */
function thrownBy(original: Error): unknown {
  return original.name === 'NonErrorThrown' && 'thrownValue' in original ? original.thrownValue : original
}

/** What the client gets for what `App._resolveError` made of an error. */
function shown(resolved: ReturnType<App['_resolveError']>): {
  message: string
  extensions: Record<string, unknown>
} {
  const { status } = resolved instanceof Response ? resolved : resolved.problem
  if (status >= 500) return INTERNAL
  const code = CODES[status] ?? 'BAD_REQUEST'
  if (resolved instanceof Response) return { message: titleFor(status), extensions: { code, status } }
  const { type: _type, title, status: _status, detail, ...own } = resolved.problem
  return { message: detail ?? title, extensions: { ...own, code, status } }
}

export type DescribeErrors = (
  errors: readonly Error[],
  c: Context,
  document: DocumentNode,
  operation: string | undefined,
) => GraphQLFormattedError[]

/**
 * Turns the errors of the fields into what the client gets. A `GraphQLError` that the application threw is a
 * message for the client. Anything else, GraphQL's own errors about a resolver's value too, goes the way of
 * an error in a route: through `mapError`, and into the log when it is a 500.
 */
export function errorsOf(app: App, schema: GraphQLSchema): DescribeErrors {
  /** `Type.field` of the nodes that have failed. The documents are kept, and so are their nodes. */
  const names = new WeakMap<ASTNode, string>()
  const nameOf = (node: FieldNode, document: DocumentNode): string => {
    const known = names.get(node)
    if (known !== undefined) return known
    let name = node.name.value
    const types = new TypeInfo(schema)
    visit(
      document,
      visitWithTypeInfo(types, {
        Field(each) {
          if (each !== node) return undefined
          name = `${types.getParentType()?.name}.${name}`
          return BREAK
        },
      }),
    )
    names.set(node, name)
    return name
  }

  return (errors, c, document, operation) => {
    const requestLogger = app.logger.forRequest(c)
    const count = { written: 0, more: 0 }
    const lines = new FirstLines(requestLogger, count)
    const described = errors.map((error): GraphQLFormattedError => {
      // GraphQL passes an error with a list in `path` on as it is, whatever class it has: it takes it for
      // one of its own. Then nothing in it is known to be for the client.
      const known = error instanceof GraphQLError ? error : undefined
      const original = known ? known.originalError : error
      if (known && (isOnPurpose(known) || isOnPurpose(original))) return known.toJSON()

      const node = known?.nodes?.[0]
      // Of GraphQL's own errors only one about an argument is at a value in the query, and not at the field:
      // a variable is `null`, say. The client chose it.
      if (known && original instanceof GraphQLError && node && node.kind !== Kind.FIELD) {
        return { ...known.toJSON(), extensions: { code: 'BAD_REQUEST' satisfies GraphqlCode } }
      }
      const field = node?.kind === Kind.FIELD ? nameOf(node, document) : undefined
      const logger = lines.child({ field, operation: operation ?? null })
      return {
        ...shown(app._resolveError(thrownBy(original ?? error), c, logger)),
        ...(known?.locations ? { locations: known.locations } : {}),
        ...(known?.path ? { path: known.path } : {}),
      }
    })
    if (count.more > 0) {
      requestLogger.error('More GraphQL fields failed', { more: count.more, operation: operation ?? null })
    }
    return described
  }
}
