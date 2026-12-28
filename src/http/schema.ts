import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context } from 'hono'
import { getCookie } from 'hono/cookie'
import {
  BadRequestException,
  UnsupportedMediaTypeException,
  ValidationException,
  type ValidationIssue,
} from './exceptions.js'
import { type Localizer, localizerFor } from './localize.js'
import { requestSignal } from './request-scope.js'

/** Schemas for one route. Any Standard Schema library works: zod, valibot, arktype. */
export interface RouteSchemas {
  params?: StandardSchemaV1
  query?: StandardSchemaV1
  headers?: StandardSchemaV1
  /** The request's cookies, as an object of names and values. */
  cookies?: StandardSchemaV1
  /** JSON body, or form fields when the request is a form. A file is a `File`: `z.file()`. */
  body?: StandardSchemaV1
  /** Shape of the returned value. The value is passed through it before it is sent. */
  response?: StandardSchemaV1
  /**
   * For a route that answers with more than one status: the shape of the value for each, or
   * `null` for a status without a body. The handler returns `reply(status, value)`. Not
   * together with `response`.
   */
  responses?: { readonly [status: number]: StandardSchemaV1 | null }
  /** For a `@Socket()` route: the data of each event that a client may send. */
  receive?: { readonly [event: string]: StandardSchemaV1 }
  /** For a `@Socket()` route: the data of each event that the server sends. */
  send?: { readonly [event: string]: StandardSchemaV1 }
}

/** A handler's result together with its status. Made with {@link reply}. */
export class Reply<Status extends number = number, Value = unknown> {
  constructor(
    readonly status: Status,
    readonly value: Value,
  ) {}
}

/**
 * Answers with a status of the handler's choice: `return reply(202, { jobId })`. On a route
 * with `responses` the value is checked against the schema of that status, by the compiler
 * and when it is sent. Without a value the response has no body.
 */
export function reply<const Status extends number>(status: Status): Reply<Status, undefined>
export function reply<const Status extends number, Value>(status: Status, value: Value): Reply<Status, Value>
export function reply(status: number, value?: unknown): Reply {
  return new Reply(status, value)
}

type MaybePromise<T> = T | Promise<T>

type Replies<R> = {
  [K in keyof R & number]: Reply<
    K,
    R[K] extends StandardSchemaV1 ? StandardSchemaV1.InferInput<R[K]> : undefined
  >
}[keyof R & number]

/**
 * What a handler may return. With `responses` it is a `reply()` for one of the declared
 * statuses, a `Response`, or nothing; otherwise anything.
 */
export type HandlerResult<S extends RouteSchemas> = S extends { responses: infer R }
  ? // biome-ignore lint/suspicious/noConfusingVoidType: a handler that returns nothing has the type void
    MaybePromise<Replies<R> | Response | void | undefined>
  : unknown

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
  readonly cookies: Part<S, 'cookies', Record<string, string>>
  readonly body: Part<S, 'body', undefined>
  /**
   * Aborts when the work for this request should stop. On an `@Sse()` route that is when the
   * client goes away or the app shuts down; on a `@Socket()` route it is when the socket has
   * ended; on other routes it is the request's own signal. With
   * `@Idempotent()`, a request that has a key goes on without its client, and this never aborts.
   */
  readonly signal: AbortSignal
  /** Type only: the route's schemas, which the typed client reads. Never set at run time. */
  readonly '~schemas'?: S
}

/**
 * The input of a request as a plugin sees it, which knows no schemas: the values that the
 * handler gets, validated where the route has a schema. See `RouteSteps.afterValidation`.
 */
export interface ValidatedInput {
  readonly params: unknown
  readonly query: unknown
  readonly headers: unknown
  readonly cookies: unknown
  /** `undefined` when the route has no `body` schema: the body is then not read. */
  readonly body: unknown
}

/** What a handler's first parameter is checked against. Parts without a schema may be typed freely. */
export interface HandlerInput<S extends RouteSchemas> {
  readonly params: Part<S, 'params', any>
  readonly query: Part<S, 'query', any>
  readonly headers: Part<S, 'headers', any>
  readonly cookies: Part<S, 'cookies', any>
  readonly body: Part<S, 'body', undefined>
  readonly signal: AbortSignal
}

/** Runtime value behind {@link Input}. Unvalidated parts are read from the request on first access. */
export class RouteInput {
  readonly #c: Context
  /** @internal */ _params: unknown
  /** @internal */ _query: unknown
  /** @internal */ _headers: unknown
  /** @internal */ _cookies: unknown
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

  get cookies(): unknown {
    this._cookies ??= getCookie(this.#c)
    return this._cookies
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

async function check(
  schema: StandardSchemaV1,
  value: unknown,
  where: Where,
  issues: ValidationIssue[],
  localizer: Localizer | undefined,
) {
  let result = localizer ? localizer.validate(schema, value) : schema['~standard'].validate(value)
  if (result instanceof Promise) result = await result
  if (result.issues) {
    for (const issue of result.issues) {
      const message = localizer ? localizer.message(issue.message) : issue.message
      issues.push({ in: where, path: pathOf(issue), message })
    }
    return undefined
  }
  return result.value
}

/** Options of {@link checkValue} and {@link checkValueAsync}. */
export interface CheckValueOptions {
  /** The status of the exception. Default 400, as for a route. */
  status?: number
  /**
   * What stands in front of the path of each issue. With `'input'` the issue of `address.postcode` has the
   * path `input.address.postcode`, and an issue of the whole value has the path `input`.
   */
  path?: string
  /** Which part of the request the value came from: `in` of each issue. Default `'body'`. */
  in?: ValidationIssue['in']
}

function passed<T>(result: StandardSchemaV1.Result<T>, options: CheckValueOptions): T {
  if (!result.issues) return result.value
  const issues = result.issues.map((issue) => ({
    in: options.in ?? 'body',
    path: [options.path, pathOf(issue)].filter(Boolean).join('.'),
    message: issue.message,
  }))
  throw new ValidationException(issues, { status: options.status })
}

/**
 * Checks a value against a schema, outside of a route: `const book = checkValue(NewBook, args.input)`. It
 * returns what the schema makes of the value. When the value does not fit, it throws the
 * `ValidationException` that a route throws, with every issue.
 *
 * For a schema that checks at once. One that needs to wait makes it throw an ordinary `Error`, which is a
 * 500: use {@link checkValueAsync} for that schema.
 */
export function checkValue<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
  options: CheckValueOptions = {},
): StandardSchemaV1.InferOutput<S> {
  const result = schema['~standard'].validate(value)
  if (result instanceof Promise) {
    // Nobody waits for it, and a rejection that nobody handles ends the process.
    result.catch(() => {})
    throw new Error(
      'hino: checkValue() got a schema that validates asynchronously. Use `await checkValueAsync(...)`.',
    )
  }
  return passed(result, options)
}

/** The same as {@link checkValue} for a schema that may have to wait, such as one that asks the database. */
export async function checkValueAsync<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
  options: CheckValueOptions = {},
): Promise<StandardSchemaV1.InferOutput<S>> {
  return passed(await schema['~standard'].validate(value), options)
}

/** Repeated query keys become arrays; single ones stay strings. */
function queryOf(c: Context): Record<string, string | string[]> {
  const all = c.req.queries()
  const query: Record<string, string | string[]> = {}
  for (const key in all) {
    // Assigning an array to `__proto__` would make it the prototype of the query: a schema
    // would then find `sort` and `filter` on it, as functions.
    if (key === '__proto__') continue
    const values = all[key]!
    query[key] = values.length === 1 ? values[0]! : values
  }
  return query
}

const FORM = /^(?:multipart\/form-data|application\/x-www-form-urlencoded)\s*(?:;|$)/i
/** `application/json` and the types built on it, such as `application/merge-patch+json`. */
const JSON_TYPE = /^application\/(?:[\w.-]+\+)?json\s*(?:;|$)/i

/**
 * The fields of a body schema that are lists. A form does not say it: a list with one file looks
 * like a single file. The schema does, when its library makes JSON Schema.
 */
function listFields(schema: StandardSchemaV1): ReadonlySet<string> {
  type Json = {
    $ref?: string
    type?: unknown
    properties?: Record<string, Json>
    $defs?: Record<string, Json>
  }
  const lists = new Set<string>()
  try {
    const { jsonSchema } = schema['~standard'] as { jsonSchema?: { input(options: object): Json } }
    // Zod refuses a schema with a date in it unless it is told to pass over what it cannot say.
    const json = jsonSchema?.input({
      target: 'draft-2020-12',
      libraryOptions: { unrepresentable: 'any' },
    })
    const resolve = (part?: Json) => (part?.$ref ? json?.$defs?.[part.$ref.replace('#/$defs/', '')] : part)
    for (const [name, field] of Object.entries(resolve(json)?.properties ?? {})) {
      if (resolve(field)?.type === 'array') lists.add(name)
    }
  } catch {
    // No JSON Schema for this one: its fields stay as the form has them.
  }
  return lists
}

const isFile = (value: string | File) => typeof value === 'object'
/** What a browser sends for a file input that was left empty: a file without a name and content. */
const isEmptyInput = (value: string | File) =>
  typeof value === 'object' && value.size === 0 && value.name === ''

/**
 * The fields of a form as a schema expects them: no empty file inputs, and a list of files as a
 * list. One text stays a text: a schema may split it, or parse it, before it is a list, and the
 * JSON Schema of such a field shows the list alone.
 */
async function formOf(c: Context, lists: ReadonlySet<string>): Promise<Record<string, unknown>> {
  const fields: Record<string, unknown> = Object.create(null)
  for (const [name, value] of Object.entries(await c.req.parseBody({ all: true }))) {
    const given = (Array.isArray(value) ? value : [value]).filter((entry) => !isEmptyInput(entry))
    // Hono makes a list of a field whose name ends with `[]`.
    if (name.endsWith('[]') || (lists.has(name) && given.every(isFile))) fields[name] = given
    else if (given.length > 0) fields[name] = given.length === 1 ? given[0] : given
  }
  return fields
}

async function bodyOf(c: Context, lists: () => ReadonlySet<string>): Promise<unknown> {
  const type = c.req.header('content-type')?.trim()
  if (type) {
    if (FORM.test(type)) {
      try {
        return await formOf(c, lists())
      } catch (cause) {
        // A multipart body without a boundary, or one that is cut short: the client's mistake.
        throw new BadRequestException('Request body is not a valid form', { cause })
      }
    }
    if (!JSON_TYPE.test(type)) {
      throw new UnsupportedMediaTypeException(
        `This route takes application/json or a form, not ${type.split(';')[0]}`,
      )
    }
  }
  const text = await c.req.text()
  if (text === '') return undefined
  // A page of another site can leave the type out, and the browser then sends the body with the user's
  // cookies and does not ask the app first. A form it can send too, but no nested values that way.
  if (!type) {
    throw new UnsupportedMediaTypeException(
      'This route takes application/json or a form, and the request has a body without a Content-Type',
    )
  }
  try {
    return JSON.parse(text)
  } catch (cause) {
    throw new BadRequestException('Request body is not valid JSON', { cause })
  }
}

/** Builds the function that validates a request, or `undefined` when the route has no request schemas. */
export function compileInput(schemas: RouteSchemas): ((c: Context) => Promise<RouteInput>) | undefined {
  const { params, query, headers, cookies, body } = schemas
  if (!params && !query && !headers && !cookies && !body) return undefined
  // Asked for with the first form: a route that only gets JSON does not need it.
  let lists: ReadonlySet<string> | undefined
  return async (c) => {
    const input = new RouteInput(c)
    const issues: ValidationIssue[] = []
    const own = localizerFor(c)
    if (params) input._params = await check(params, c.req.param(), 'params', issues, own)
    if (query) input._query = await check(query, queryOf(c), 'query', issues, own)
    if (headers) input._headers = await check(headers, c.req.header(), 'headers', issues, own)
    if (cookies) input._cookies = await check(cookies, getCookie(c), 'cookies', issues, own)
    if (body) {
      const value = await bodyOf(c, () => (lists ??= listFields(body)))
      input._body = await check(body, value, 'body', issues, own)
    }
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
