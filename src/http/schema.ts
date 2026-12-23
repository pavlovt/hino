import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context } from 'hono'
import { BadRequestException, ValidationException, type ValidationIssue } from './exceptions.js'
import { requestSignal } from './request-scope.js'

/** Schemas for one route. Any Standard Schema library works: zod, valibot, arktype. */
export interface RouteSchemas {
  params?: StandardSchemaV1
  query?: StandardSchemaV1
  headers?: StandardSchemaV1
  /** JSON body, or form fields when the request is a form. */
  body?: StandardSchemaV1
  /** Shape of the returned value. The value is passed through it before it is sent. */
  response?: StandardSchemaV1
}

type Part<S, K extends string, Fallback> =
  S extends Record<K, infer V>
    ? V extends StandardSchemaV1
      ? StandardSchemaV1.InferOutput<V>
      : Fallback
    : Fallback

/**
 * The first argument of a route handler. Parts with a schema hold the validated value;
 * the others hold what Hono parsed. `body` is only read when it has a schema.
 */
export interface Input<S extends RouteSchemas = {}> {
  readonly params: Part<S, 'params', Record<string, string>>
  readonly query: Part<S, 'query', Record<string, string>>
  readonly headers: Part<S, 'headers', Record<string, string>>
  readonly body: Part<S, 'body', undefined>
  /**
   * Aborts when the work for this request should stop. On an `@Sse()` route that is when the
   * client goes away or the app shuts down; on other routes it is the request's own signal.
   */
  readonly signal: AbortSignal
  /** Type only: the route's schemas, which the typed client reads. Never set at run time. */
  readonly '~schemas'?: S
}

/** What a handler's first parameter is checked against. Parts without a schema may be typed freely. */
export interface HandlerInput<S extends RouteSchemas> {
  readonly params: Part<S, 'params', any>
  readonly query: Part<S, 'query', any>
  readonly headers: Part<S, 'headers', any>
  readonly body: Part<S, 'body', undefined>
  readonly signal: AbortSignal
}

/** Runtime value behind {@link Input}. Unvalidated parts are read from the request on first access. */
export class RouteInput {
  readonly #c: Context
  /** @internal */ _params: unknown
  /** @internal */ _query: unknown
  /** @internal */ _headers: unknown
  /** @internal */ _body: unknown

  constructor(c: Context) {
    this.#c = c
  }

  get params(): unknown {
    this._params ??= this.#c.req.param()
    return this._params
  }

  get query(): unknown {
    this._query ??= this.#c.req.query()
    return this._query
  }

  get headers(): unknown {
    this._headers ??= this.#c.req.header()
    return this._headers
  }

  get body(): unknown {
    return this._body
  }

  get signal(): AbortSignal {
    return requestSignal(this.#c)
  }
}

type Where = ValidationIssue['in']

function pathOf(issue: StandardSchemaV1.Issue): string {
  if (!issue.path) return ''
  return issue.path.map((segment) => String(typeof segment === 'object' ? segment.key : segment)).join('.')
}

async function check(schema: StandardSchemaV1, value: unknown, where: Where, issues: ValidationIssue[]) {
  let result = schema['~standard'].validate(value)
  if (result instanceof Promise) result = await result
  if (result.issues) {
    for (const issue of result.issues) issues.push({ in: where, path: pathOf(issue), message: issue.message })
    return undefined
  }
  return result.value
}

/** Repeated query keys become arrays; single ones stay strings. */
function queryOf(c: Context): Record<string, string | string[]> {
  const all = c.req.queries()
  const query: Record<string, string | string[]> = {}
  for (const key in all) {
    const values = all[key]!
    query[key] = values.length === 1 ? values[0]! : values
  }
  return query
}

async function bodyOf(c: Context): Promise<unknown> {
  const type = c.req.header('content-type') ?? ''
  if (type.startsWith('multipart/form-data') || type.startsWith('application/x-www-form-urlencoded')) {
    return c.req.parseBody({ all: true })
  }
  const text = await c.req.text()
  if (text === '') return undefined
  try {
    return JSON.parse(text)
  } catch (cause) {
    throw new BadRequestException('Request body is not valid JSON', { cause })
  }
}

/** Builds the function that validates a request, or `undefined` when the route has no request schemas. */
export function compileInput(schemas: RouteSchemas): ((c: Context) => Promise<RouteInput>) | undefined {
  const { params, query, headers, body } = schemas
  if (!params && !query && !headers && !body) return undefined
  return async (c) => {
    const input = new RouteInput(c)
    const issues: ValidationIssue[] = []
    if (params) input._params = await check(params, c.req.param(), 'params', issues)
    if (query) input._query = await check(query, queryOf(c), 'query', issues)
    if (headers) input._headers = await check(headers, c.req.header(), 'headers', issues)
    if (body) input._body = await check(body, await bodyOf(c), 'body', issues)
    if (issues.length > 0) throw new ValidationException(issues)
    return input
  }
}

/** Passes a handler's return value through the response schema. Returns the issues instead of throwing. */
export function checkResponse(
  schema: StandardSchemaV1,
  value: unknown,
): StandardSchemaV1.Result<unknown> | Promise<StandardSchemaV1.Result<unknown>> {
  return schema['~standard'].validate(value)
}
