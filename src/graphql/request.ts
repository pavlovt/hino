import type { ExecutionResult, GraphQLError, GraphQLFormattedError } from 'graphql'
import { type Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { App } from '../app.js'
import { inject } from '../di/inject.js'
import { forLog } from '../error-for-log.js'
import { bodyLimited } from '../http/body-limit.js'
import { OPERATION } from '../operation.js'
import { costCheck } from './cost.js'
import { errorsOf, type GraphqlCode, hiddenIn, refusalOf } from './errors.js'
import type { GraphqlOptions } from './index.js'
import { isPromise } from './purpose.js'
import { createRunner, type GraphqlRequest, operationOf } from './run.js'
import { assertSchema, collectFields } from './table.js'

const JSON_TYPE = 'application/json'
/** The media type that the GraphQL over HTTP specification adds. */
const RESPONSE_TYPE = 'application/graphql-response+json'
const ANSWERS = [RESPONSE_TYPE, JSON_TYPE, 'application/*', '*/*']

/** The refusals that say that somebody is trying what they should not. */
const PROBING = new Set<string>([
  'TOO_DEEP',
  'TOO_MANY_FIELDS',
  'TOO_LARGE',
  'INTROSPECTION',
  'COST',
  'ARGUMENT_TOO_LARGE',
] satisfies GraphqlCode[])

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const partsOf = (value: string): string[] => value.split(';').map((part) => part.trim())

/** Whether the body says that it is JSON, in UTF-8. A form of another site cannot say so. */
function isJson(header: string | undefined): boolean {
  const [type, ...parameters] = partsOf((header ?? '').toLowerCase())
  return (
    type === JSON_TYPE &&
    parameters.every((each) => !each.startsWith('charset=') || /^charset="?utf-8"?$/.test(each))
  )
}

/** The media types that the client takes. Without the header it takes any. */
function acceptedBy(header: string | undefined): Set<string> {
  if (!header?.trim()) return new Set(['*/*'])
  const types = new Set<string>()
  for (const range of header.toLowerCase().split(',')) {
    const [type, ...parameters] = partsOf(range)
    // `q=0` says that it does not take it.
    if (type && !parameters.some((each) => /^q=0(?:\.0*)?$/.test(each))) types.add(type)
  }
  return types
}

/** The parts of the body that GraphQL needs, or what is wrong with it. */
function readRequest(body: Record<string, unknown>): GraphqlRequest | string {
  const { query, operationName, variables, extensions } = body
  if (typeof query !== 'string') return '`query` is not a string'
  if (operationName != null && typeof operationName !== 'string') return '`operationName` is not a string'
  if (variables != null && !isObject(variables)) return '`variables` is not an object'
  if (extensions != null && !isObject(extensions)) return '`extensions` is not an object'
  return { query, operationName, variables }
}

/** Answers with GraphQL's own shape in every case, since a GraphQL client reads `errors`. */
function answer(
  c: Context,
  status: ContentfulStatusCode,
  body: { data?: unknown; errors?: readonly GraphQLFormattedError[] },
  headers: Record<string, string> = {},
): Response {
  const type = acceptedBy(c.req.header('accept')).has(RESPONSE_TYPE)
    ? RESPONSE_TYPE
    : `${JSON_TYPE}; charset=utf-8`
  return c.body(JSON.stringify(body), status, { ...headers, 'content-type': type })
}

const refuse = (
  c: Context,
  status: ContentfulStatusCode,
  message: string,
  code: GraphqlCode = 'BAD_REQUEST',
  headers?: Record<string, string>,
) => answer(c, status, { errors: [{ message, extensions: { code } }] }, headers)

/** The router of the endpoint. Runs at boot, when the singletons exist, and checks everything it can. */
export function createRouter(options: GraphqlOptions): Hono {
  const app = inject(App)
  const { schema } = options
  assertSchema(schema)
  const runner = createRunner({
    schema,
    table: collectFields(schema, options.resolvers ?? [], app),
    maxDepth: options.maxDepth ?? 8,
    maxRootFields: options.maxRootFields ?? 10,
    maxTokens: options.maxTokens ?? 2_000,
    introspection: options.introspection === true,
    validationRules: options.validationRules ?? [],
    cache: options.cache ?? 200,
  })
  const describeErrors = errorsOf(app, schema)
  const overCost = options.cost && costCheck(schema, options.cost)

  const warn = (c: Context, code: string, operation?: string) =>
    app.logger.forRequest(c).warn('A GraphQL query was refused', { code, operation: operation ?? null })

  /** Answers a query that did not run: 400 when it could not be read, 422 when it could and is wrong. */
  const refuseAll = (c: Context, status: 400 | 422, errors: readonly GraphQLError[], operation?: string) => {
    const refusals = errors.map(refusalOf)
    const probing = refusals.find(({ extensions }) => PROBING.has(extensions.code))
    if (probing) warn(c, probing.extensions.code, operation)
    const [hidden, ...more] = errors.flatMap((error) => hiddenIn(error) ?? [])
    if (hidden) {
      // One line for a request. The client chose the value, so it is no error of the server.
      app.logger.forRequest(c).warn('A GraphQL scalar threw an error for a value of the client', {
        error: forLog(hidden.cause),
        more: more.length,
        operation: operation ?? null,
      })
    }
    return answer(c, status, { errors: refusals })
  }

  const handle = async (c: Context): Promise<Response> => {
    if (!isJson(c.req.header('content-type'))) {
      return refuse(c, 415, 'Send the query as application/json, in UTF-8')
    }
    const accepted = acceptedBy(c.req.header('accept'))
    if (!ANSWERS.some((type) => accepted.has(type))) {
      return refuse(c, 406, `The answer is ${RESPONSE_TYPE} or ${JSON_TYPE}`)
    }
    let body: unknown
    try {
      body = JSON.parse(await c.req.text())
    } catch {
      // One that went over the limit while it was read is answered by the limit, in place of this.
      return refuse(c, 400, 'The body is not JSON')
    }
    if (Array.isArray(body)) {
      return refuse(c, 400, 'A list of operations is not taken: send one with each request')
    }
    if (!isObject(body)) return refuse(c, 400, 'The body is not a JSON object')
    const request = readRequest(body)
    if (typeof request === 'string') return refuse(c, 422, request)

    const checked = runner.check(request.query)
    const operation = checked.document && operationOf(checked.document, request.operationName)
    const name = operation?.name?.value
    if (operation) OPERATION.set(c, { type: operation.operation, name })
    if (checked.errors) return refuseAll(c, checked.document ? 422 : 400, checked.errors, name)
    if (operation?.operation === 'subscription') {
      return refuse(c, 400, 'This endpoint has no subscriptions')
    }
    // Without an operation nothing runs: `execute` says that it is not there.
    const refusal = operation && overCost?.(checked.document, operation, request.variables)
    if (refusal) return refuseAll(c, 422, [refusal], name)

    const running = runner.execute(checked.document, request, c)
    const result: ExecutionResult = isPromise(running) ? await running : running
    // The status says whether the query ran, and not whether each field did.
    if (!('data' in result)) return refuseAll(c, 422, result.errors ?? [], name)
    if (!result.errors) return answer(c, 200, { data: result.data })
    const described = describeErrors(result.errors, c, checked.document, name)
    return answer(c, 200, { errors: described, data: result.data })
  }

  const router = new Hono()
  const limit = options.bodyLimit ?? 100 * 1024
  if (limit !== false) {
    router.use(
      '/',
      bodyLimited(limit, (c) => {
        warn(c, 'TOO_LARGE')
        return refuse(c, 413, `The request body may be ${limit} bytes at most`, 'TOO_LARGE')
      }),
    )
  }
  router.post('/', async (c) => {
    try {
      return await handle(c)
    } catch (error) {
      app.logger.forRequest(c).error('The GraphQL endpoint failed', { error: forLog(error) })
      return refuse(c, 500, 'Internal error', 'INTERNAL')
    }
  })
  // A query in the URL is in every log, and a link of another site could ask for it.
  router.all('/', (c) => refuse(c, 405, 'Send the query with POST', 'BAD_REQUEST', { allow: 'POST' }))
  return router
}
