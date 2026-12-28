import type { DocumentNode, ExecutionResult, GraphQLError, GraphQLFormattedError } from 'graphql'
import { type Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { App } from '../app.js'
import { inject } from '../di/inject.js'
import { forLog } from '../error-for-log.js'
import { bodyLimited } from '../http/body-limit.js'
import { TooManyRequestsException } from '../http/exceptions.js'
import { isAsyncIterable, openEventStream } from '../http/sse.js'
import { OPERATION } from '../operation.js'
import type { GraphqlCode } from './codes.js'
import { costCheck } from './cost.js'
import { errorsOf, hiddenIn, refusalOf } from './errors.js'
import type { GraphqlOptions } from './index.js'
import { DEFAULT_LIMITS, subscriptionHasField } from './limits.js'
import { isPromise, noted } from './purpose.js'
import { createRunner, type GraphqlRequest, operationOf } from './run.js'
import { withScalars } from './scalars.js'
import { COMMENT, COMPLETE, Endpoint, nextEvent, streamText, subscriptionSettings } from './subscriptions.js'
import { assertSchema, collectFields } from './table.js'

const JSON_TYPE = 'application/json'
/** The media type that the GraphQL over HTTP specification adds. */
const RESPONSE_TYPE = 'application/graphql-response+json'
const ANSWERS = [RESPONSE_TYPE, JSON_TYPE, 'application/*', '*/*']
const EVENTS_TYPE = 'text/event-stream'

const takesJson = (accepted: Set<string>) => ANSWERS.some((type) => accepted.has(type))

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

/** The requests whose client takes a stream of events and no JSON. */
const ONLY_EVENTS = new WeakSet<Context>()
/** What such a client gets as an event. The others are not about the query, and it tries some of them again. */
const AS_EVENT = new Set([200, 400, 422])

/** Answers with GraphQL's own shape in every case, since a GraphQL client reads `errors`. */
function answer(
  c: Context,
  status: ContentfulStatusCode,
  body: { data?: unknown; errors?: readonly GraphQLFormattedError[] },
  headers: Record<string, string> = {},
): Response {
  if (AS_EVENT.has(status) && ONLY_EVENTS.has(c)) {
    // The client of `graphql-sse` takes any other status for a network error, and asks again.
    return c.body(nextEvent(body) + COMPLETE, 200, {
      ...headers,
      'content-type': EVENTS_TYPE,
      'cache-control': 'no-cache',
    })
  }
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
  const given: unknown = options.schema
  assertSchema(given)
  const schema = withScalars(given, options.scalars)
  const settings = subscriptionSettings(options.subscriptions)
  if (settings && !schema.getSubscriptionType()) {
    throw new Error('hinojs/graphql: `subscriptions` is on, and the schema has no Subscription type.')
  }
  const endpoint = settings && new Endpoint(app, settings)
  const runner = createRunner({
    schema,
    ...collectFields(schema, options, app),
    maxDepth: options.maxDepth ?? DEFAULT_LIMITS.maxDepth,
    maxRootFields: options.maxRootFields ?? DEFAULT_LIMITS.maxRootFields,
    maxFields: options.maxFields ?? DEFAULT_LIMITS.maxFields,
    maxTokens: options.maxTokens ?? DEFAULT_LIMITS.maxTokens,
    introspection: options.introspection === true,
    validationRules: [...(endpoint ? [subscriptionHasField] : []), ...(options.validationRules ?? [])],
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

  /** Answers a subscription that passed every check: with a stream, or with why there is none. */
  const stream = async (
    endpoint: Endpoint,
    c: Context,
    document: DocumentNode,
    request: GraphqlRequest,
    name: string | undefined,
  ): Promise<Response> => {
    const place = endpoint.take(c, name)
    if (!place) {
      return refuse(c, 503, 'Too many open subscriptions', 'UNAVAILABLE', { 'retry-after': '5' })
    }
    const settled = app._streams.starting()
    let source: AsyncIterator<ExecutionResult> | undefined
    let opened = false
    try {
      try {
        app._streams.prepare(c)
      } catch {
        return refuse(c, 503, 'The server is shutting down', 'UNAVAILABLE')
      }
      const result = await runner.subscribe(document, request, c, async () => {
        if (!(await place.admit())) throw new TooManyRequestsException()
      })
      if (isAsyncIterable(result)) source = result[Symbol.asyncIterator]()
      // A field with `subscribe` in the schema has not asked for its place yet.
      if (place.refused || (source && !(await place.admit()))) {
        return refuse(c, 429, 'Too many open subscriptions', 'TOO_MANY_REQUESTS')
      }
      if (!source) {
        const { errors = [] } = result as ExecutionResult
        // With a path it is what a guard or the method threw, and not a mistake in the query.
        if (!errors.some(({ path }) => path)) return refuseAll(c, 422, errors, name)
        return answer(c, 200, { data: null, errors: describeErrors(errors, c, document, name) })
      }
      const events = streamText(
        source,
        c,
        place,
        endpoint.settings.heartbeat,
        ({ data, errors }) =>
          errors ? { errors: describeErrors(errors, c, document, name), data } : { data },
        // Only the application's own code can make the source fail.
        (error) => {
          const thrown = noted(error ?? new Error('The source of the subscription threw nothing')) as Error
          return { data: null, errors: describeErrors([thrown], c, document, name) }
        },
      )
      const response = openEventStream(c, {
        iterator: events,
        open: (to) => to.write(COMMENT),
        send: (to, text) => to.write(text as string),
        opened: (stop) => place.opened(stop),
        streams: app._streams,
        logger: app.logger,
      })
      opened = true
      return response
    } finally {
      if (!opened) {
        await app._streams.release(() => place.finish(source), c, app.logger)
      }
      settled()
    }
  }

  const handle = async (c: Context): Promise<Response> => {
    if (!isJson(c.req.header('content-type'))) {
      return refuse(c, 415, 'Send the query as application/json, in UTF-8')
    }
    const accepted = acceptedBy(c.req.header('accept'))
    const takesEvents = endpoint !== undefined && accepted.has(EVENTS_TYPE)
    if (!takesJson(accepted)) {
      if (!takesEvents) return refuse(c, 406, `The answer is ${RESPONSE_TYPE} or ${JSON_TYPE}`)
      ONLY_EVENTS.add(c)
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
    const subscribes = operation?.operation === 'subscription'
    if (subscribes && !endpoint) return refuse(c, 400, 'This endpoint has no subscriptions')
    // By its name: a client that takes anything would wait for the end of an answer that has none.
    if (subscribes && !takesEvents) return refuse(c, 406, `The answer to a subscription is ${EVENTS_TYPE}`)
    // Without an operation nothing runs: `execute` says that it is not there.
    const refusal = operation && overCost?.(checked.document, operation, request.variables)
    if (refusal) return refuseAll(c, 422, [refusal], name)
    if (subscribes && endpoint) return stream(endpoint, c, checked.document, request, name)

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
