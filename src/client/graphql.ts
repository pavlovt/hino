import type { GraphqlCode } from '../graphql/codes.js'
import type { ClientOptions } from './index.js'
import { ClientError, type FetchLike, isJson, mergeHeaders, problemIn, readMessages } from './shared.js'

// The types of a query. `T` is a type of the file that `createGraphqlTypes` made. The file describes itself
// (`$` for the arguments, `$on` for the cases, `$leaf` for the names of scalars, `__typename`), so no type here
// needs the schema.

type Composite = { __typename: string }
/** The type under the lists and the `null`. A scalar that the application typed as `any` is no object. */
type Unwrap<T> = 0 extends 1 & T
  ? unknown
  : T extends null | undefined
    ? never
    : T extends readonly (infer U)[]
      ? Unwrap<U>
      : T
/** `R` under the lists and the `null` of `T`. */
type Wrap<T, R> = T extends null | undefined ? T : T extends readonly (infer U)[] ? Wrap<U, R>[] : R
type ArgsOf<T, K> = T extends { $?: infer A }
  ? K extends keyof NonNullable<A>
    ? NonNullable<A>[K]
    : never
  : never
type CasesOf<T> = T extends { $on?: infer C } ? NonNullable<C> : never
type Skip = false | null | undefined
type WithArgs<A> = [A] extends [never] ? {} : {} extends A ? { $?: A } : { $: A }
type FieldSelection<T, K extends keyof T> = [Unwrap<T[K]>] extends [Composite]
  ? Selection<Unwrap<T[K]>> & WithArgs<ArgsOf<T, K>>
  : [ArgsOf<T, K>] extends [never]
    ? true
    : {} extends ArgsOf<T, K>
      ? true | { $?: ArgsOf<T, K> }
      : { $: ArgsOf<T, K> }
type Own<T> = Exclude<keyof T, '$' | '$on' | '$leaf'> & string

/** What may be asked of `T`: `const card = { title: true } as const satisfies Selection<Book>`. */
export type Selection<T> = { [K in Own<T>]?: FieldSelection<T, K> | Skip } & {
  [K in Own<T> as `${string}:${K}`]?: FieldSelection<T, K> | Skip
} & ([CasesOf<T>] extends [never] ? {} : { $on?: { [N in keyof CasesOf<T>]?: Selection<CasesOf<T>[N]> } })

type FieldOf<K> = K extends `${string}:${infer F}` ? F : K
type NameOf<K> = K extends `${infer A}:${string}` ? A : K
type Simplify<T> = { [K in keyof T]: T[K] } & {}
/** The keys that are asked for. Not those of `Selection<Book>` itself, which stand for every alias there can be. */
type Asked<S> = {
  [K in keyof S]: K extends '$' | '$on'
    ? never
    : string extends NameOf<K>
      ? never
      : S[K] extends Skip
        ? never
        : K
}[keyof S]
/** The keys whose value cannot be one that leaves the field out. */
type Sure<S> = {
  [K in keyof S]: K extends '$' | '$on'
    ? never
    : Skip extends S[K]
      ? never
      : undefined extends S[K]
        ? never
        : null extends S[K]
          ? never
          : false extends S[K]
            ? never
            : K
}[keyof S]
type Value<T, S> = [Unwrap<T>] extends [Composite] ? Wrap<T, ResultOf<Unwrap<T>, S>> : T
type Plain<T, S> = Simplify<
  {
    [K in Asked<S> & Sure<S> as NameOf<K>]: FieldOf<K> extends keyof T ? Value<T[FieldOf<K>], S[K]> : never
  } & {
    [K in Exclude<Asked<S>, Sure<S>> as NameOf<K>]?: FieldOf<K> extends keyof T
      ? Value<T[FieldOf<K>], Exclude<S[K], Skip>>
      : never
  }
>

/** What the selection `S` of `T` answers: `type Card = ResultOf<Book, typeof card>`. */
export type ResultOf<T, S> = S extends { $on: infer C }
  ? T extends { __typename: infer N extends string }
    ? {
        [M in N]: Simplify<
          Plain<Omit<T, '__typename'> & { __typename: M }, S> &
            (M extends keyof C ? (M extends keyof CasesOf<T> ? ResultOf<CasesOf<T>[M], C[M]> : {}) : {})
        >
      }[N]
    : never
  : Plain<T, S>

// TypeScript does not look for names that are too many in the value of a generic parameter. These give `never`
// to each such name. None may give `unknown`: with a selection that does not fit at all, TypeScript takes the
// constraint in its place, and the mistake would pass.
type ExactInput<A, V> = unknown extends A
  ? V
  : V extends readonly (infer E)[]
    ? NonNullable<A> extends readonly (infer B)[]
      ? readonly ExactInput<B, E>[]
      : V
    : V extends object
      ? { [K in keyof V]: K extends keyof NonNullable<A> ? ExactInput<NonNullable<A>[K], V[K]> : never }
      : V
type CheckKey<T, K, V> = FieldOf<K> extends Own<T> ? CheckField<T, FieldOf<K>, V> : never
type CheckField<T, F extends keyof T, V> = V extends object
  ? ([Unwrap<T[F]>] extends [Composite] ? NotEmpty<V> : unknown) & {
      [K in keyof V]: K extends '$'
        ? ExactInput<ArgsOf<T, F>, V[K]>
        : [Unwrap<T[F]>] extends [Composite]
          ? CheckIn<Unwrap<T[F]>, V, K>
          : never
    }
  : V
type CheckIn<T, S, K extends keyof S> = K extends '$on'
  ? CheckCases<T, S, S[K]>
  : true extends TwinClash<T, S, K>
    ? never
    : CheckKey<T, K, S[K]>
type CheckCases<T, S, C> = {
  [N in keyof C]: N extends keyof CasesOf<T> ? CheckCase<CasesOf<T>[N], C[N], RestOf<T, S, C, N>> : never
}
/** `Rest` is what else is asked of the same object, outside of the case and in the others. */
type CheckCase<T, S, Rest> = S extends object
  ? NotEmpty<S> & {
      [K in keyof S]: true extends (IsOpen<S> extends true ? never : FieldsClash<T, S, K, Rest>)
        ? never
        : CheckIn<T, S, K>
    }
  : S
type CheckRoot<T, S, K> = S extends object
  ? NotEmpty<S> & {
      [F in keyof S]: K extends 'subscription'
        ? true extends NotAlone<S, F>
          ? never
          : CheckIn<T, S, F>
        : CheckIn<T, S, F>
    }
  : S
/** A subscription is one field, and not `__typename`. */
type NotAlone<S, F> =
  IsOpen<S> extends true
    ? false
    : F extends Asked<S>
      ? [Exclude<Asked<S>, F>] extends [never]
        ? FieldOf<F> extends '__typename'
          ? true
          : false
        : true
      : false
/** Where no field is asked for, a property is missing, whose name is the message of the error. */
type NotEmpty<S> =
  IsOpen<S> extends true
    ? unknown
    : [Asked<S>] extends [never]
      ? S extends { $on: infer C }
        ? [{ [N in keyof C]: C[N] extends Skip ? never : N }[keyof C]] extends [never]
          ? Empty
          : unknown
        : Empty
      : unknown
type Empty = { 'ask for a field here': never }

// Two fields with one name in the answer: the server refuses the query unless they can be one ("Field Selection
// Merging" of the GraphQL specification). `X` is `true` where no object can have both, as in two cases: then only the
// shapes of their values have to be the same. Each type here is `true` for a pair that cannot be one.
type Differ<A, B> = [A] extends [B] ? ([B] extends [A] ? false : true) : true
/** The keys of `S` whose name in the answer is that of `K`. */
type Named<S, K> = NameOf<K> extends infer N extends string ? Extract<keyof S, N | `${N}:${string}`> : never
/** A plain value by its type in GraphQL, since `ID` and `String` are both `string` here. */
type LeafOf<T, F extends keyof T> = F extends '__typename'
  ? string
  : T extends { $leaf?: infer L }
    ? F extends keyof NonNullable<L>
      ? NonNullable<L>[F]
      : T[F]
    : T[F]
type FieldClash<T1, F1, V1, T2, F2, V2, X> = F1 extends keyof T1
  ? F2 extends keyof T2
    ? X extends true
      ? ShapeClash<T1, F1, V1, T2, F2, V2, X>
      : true extends Differ<F1, F2>
        ? true
        : // Each argument is a variable of its own, so two fields with arguments never have the same ones.
          '$' extends keyof V1 | keyof V2
          ? true
          : ShapeClash<T1, F1, V1, T2, F2, V2, X>
    : never
  : never
type ShapeClash<T1, F1 extends keyof T1, V1, T2, F2 extends keyof T2, V2, X> = [Unwrap<T1[F1]>] extends [
  Composite,
]
  ? [Unwrap<T2[F2]>] extends [Composite]
    ? true extends Differ<Wrap<T1[F1], 1>, Wrap<T2[F2], 1>>
      ? true
      : PartsClash<PartsOf<Unwrap<T1[F1]>, V1>, PartsOf<Unwrap<T2[F2]>, V2>, X>
    : true
  : [Unwrap<T2[F2]>] extends [Composite]
    ? true
    : Differ<LeafOf<T1, F1>, LeafOf<T2, F2>>
type PartsClash<P1, P2, X> = P1 extends [infer T1, infer S1]
  ? { [K in keyof S1]-?: FieldsClash<T1, S1, K, P2, X> }[keyof S1]
  : never
/**
 * Whether a selection has any name, as one of the type `Selection<Book>` itself. TypeScript also looks at such a
 * one on its way to the real one. It has no end, and nothing is known of what it asks.
 */
type IsOpen<S> = '~:__typename' extends keyof S ? true : false
/** The fields of a selection and those of its cases, each with the type that they are of. */
type PartsOf<T, S> =
  IsOpen<S> extends true ? never : [T, S] | (S extends { $on: infer C } ? CaseParts<T, C, keyof C> : never)
type CaseParts<T, C, N extends keyof C> = N extends keyof CasesOf<T>
  ? IsOpen<C[N]> extends true
    ? never
    : [CasesOf<T>[N], C[N]]
  : never
type RestOf<T, S, C, N> =
  IsOpen<S> extends true ? never : [T, Omit<S, '$on'>] | CaseParts<T, C, Exclude<keyof C, N>>
/** Whether both are object types, and not the same one. */
type Apart<T1, T2> = [CasesOf<T1> | CasesOf<T2>] extends [never]
  ? T1 extends { __typename: infer N1 }
    ? T2 extends { __typename: infer N2 }
      ? Differ<N1, N2>
      : false
    : false
  : false
/** The field `K` of `S1` against those with its name in `Parts`. A field that is left out is none. */
type FieldsClash<T1, S1, K extends keyof S1, Parts, X = false> = K extends '$' | '$on'
  ? never
  : Parts extends [infer T2, infer S2]
    ? {
        [K2 in Named<S2, K>]: [Exclude<S1[K], Skip>] extends [never]
          ? never
          : [Exclude<S2[K2], Skip>] extends [never]
            ? never
            : FieldClash<
                T1,
                FieldOf<K>,
                Exclude<S1[K], Skip>,
                T2,
                FieldOf<K2>,
                Exclude<S2[K2], Skip>,
                X extends true ? true : Apart<T1, T2>
              >
      }[Named<S2, K>]
    : never
/** The field `K` against the others of the same selection, such as `title` and `'title:name'`. */
type TwinClash<T, S, K extends keyof S> =
  IsOpen<S> extends true
    ? never
    : [Exclude<Named<S, K>, K>] extends [never]
      ? never
      : FieldsClash<T, S, K, [T, Omit<S, K>]>

type Kind = 'query' | 'mutation' | 'subscription'
type Root<S, K extends Kind> = S extends { [Each in K]: infer T } ? T : never
/** `never` for a root that the schema does not have. */
type RootSelection<S, K extends Kind> = [Root<S, K>] extends [never] ? never : Selection<Root<S, K>>

/** What `createGraphqlTypes` of `hinojs/graphql` writes for the client beside the types. */
export type GraphqlSchema<S = unknown> = {
  query: string
  mutation?: string
  subscription?: string
  /** For each field that leads to an object or has arguments: the name of that object, and the arguments. */
  types: Record<string, Record<string, readonly [type: string | null, args?: Record<string, string>]>>
  /** Only a type: the types of the file. */
  readonly '~schema'?: S
}

/** One error of an answer. */
export interface GraphqlFault {
  message: string
  path?: (string | number)[]
  locations?: { line: number; column: number }[]
  extensions?: { code?: GraphqlCode | (string & {}); status?: number; [key: string]: unknown }
}

/** The answer has `errors`. `data` is what was answered beside them, and `code` that of the first error. */
export class GraphqlError extends ClientError {
  override name = 'GraphqlError'
  readonly code: GraphqlCode | (string & {}) | undefined

  constructor(
    readonly errors: GraphqlFault[],
    readonly data: unknown,
    response: Response,
  ) {
    super(response.status, undefined, response)
    const [first] = errors
    if (typeof first?.message === 'string') this.message = first.message
    this.code = first?.extensions?.code
  }
}

export interface GraphqlClientOptions extends Omit<ClientOptions, 'WebSocket'> {
  /** The path of the endpoint, with the app's prefix. Default `/graphql`. */
  path?: string
}

export interface GraphqlCallOptions {
  signal?: AbortSignal
  /** In place of the client's `fetch`, for this call: SvelteKit gives each `load` one of its own. */
  fetch?: FetchLike
  headers?: Record<string, string>
  /** The name of the operation, for the server's log and traces. */
  name?: string
  /** Returns `{ data, errors }` when fields failed, and does not throw. */
  partial?: boolean
}

export interface GraphqlStreamOptions extends GraphqlCallOptions {
  /** `false`: a stream that the server cut ends the loop, and no new one is opened. */
  retry?: false
}

/** What is sent for a selection. */
export interface GraphqlDocument<R> {
  query: string
  variables: Record<string, unknown>
  operationName?: string
  /** Only a type: what is answered. */
  readonly '~result'?: R
}

type Whole = { partial?: false }
type Partly = { partial: true }
type PartlyAnswered<T> = { data: T | null; errors: GraphqlFault[] }

// `const` keeps `true` from becoming `boolean`, which would read as "maybe asked". The check is in the parameter
// and not in the constraint: the constraint gives the editor its names, and the check the errors.
export interface GraphqlClient<S> {
  query<const Q extends RootSelection<S, 'query'>>(
    selection: Q & CheckRoot<Root<S, 'query'>, Q, 'query'>,
    options?: GraphqlCallOptions & Whole,
  ): Promise<ResultOf<Root<S, 'query'>, Q>>
  query<const Q extends RootSelection<S, 'query'>>(
    selection: Q & CheckRoot<Root<S, 'query'>, Q, 'query'>,
    options: GraphqlCallOptions & Partly,
  ): Promise<PartlyAnswered<ResultOf<Root<S, 'query'>, Q>>>
  mutation<const Q extends RootSelection<S, 'mutation'>>(
    selection: Q & CheckRoot<Root<S, 'mutation'>, Q, 'mutation'>,
    options?: GraphqlCallOptions & Whole,
  ): Promise<ResultOf<Root<S, 'mutation'>, Q>>
  mutation<const Q extends RootSelection<S, 'mutation'>>(
    selection: Q & CheckRoot<Root<S, 'mutation'>, Q, 'mutation'>,
    options: GraphqlCallOptions & Partly,
  ): Promise<PartlyAnswered<ResultOf<Root<S, 'mutation'>, Q>>>
  /** Sent when the loop asks for its first event, and again when the server cut the stream before its end. */
  subscription<const Q extends RootSelection<S, 'subscription'>>(
    selection: Q & CheckRoot<Root<S, 'subscription'>, Q, 'subscription'>,
    options?: GraphqlStreamOptions & Whole,
  ): AsyncIterable<ResultOf<Root<S, 'subscription'>, Q>>
  subscription<const Q extends RootSelection<S, 'subscription'>>(
    selection: Q & CheckRoot<Root<S, 'subscription'>, Q, 'subscription'>,
    options: GraphqlStreamOptions & Partly,
  ): AsyncIterable<PartlyAnswered<ResultOf<Root<S, 'subscription'>, Q>>>
  /** What would be sent, for a client with a cache of its own. Sends nothing. */
  document<K extends Kind, const Q extends RootSelection<S, K>>(
    kind: K,
    selection: Q & CheckRoot<Root<S, K>, Q, K>,
    name?: string,
  ): GraphqlDocument<ResultOf<Root<S, K>, Q>>
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isSkipped = (value: unknown): boolean => value === false || value === null || value === undefined

/** What an object has itself, and not what every object has, such as `constructor`. */
const own = <T>(from: Record<string, T> | undefined, name: string): T | undefined =>
  from !== undefined && Object.hasOwn(from, name) ? from[name] : undefined

/** A selection may be built from what a user typed, which must not add text to the query. */
function checked(name: string): string {
  if (/^[_A-Za-z][_0-9A-Za-z]*$/.test(name)) return name
  throw new Error(`hino client: ${JSON.stringify(name)} is not a name in GraphQL.`)
}

function documentOf(
  schema: GraphqlSchema,
  kind: Kind,
  selection: unknown,
  operationName: string | undefined,
): GraphqlDocument<never> {
  const root = schema[kind]
  if (root === undefined) throw new Error(`hino client: the schema file has no ${kind}. Make the file again?`)
  const variables: Record<string, unknown> = {}
  const declared: string[] = []

  const argumentsOf = (args: unknown, types: Record<string, string> | undefined, place: string): string => {
    if (args === undefined) return ''
    if (!isObject(args)) throw new Error(`hino client: \`$\` of ${place} is an object with its arguments.`)
    const parts: string[] = []
    for (const [name, value] of Object.entries(args)) {
      if (value === undefined) continue
      const type = own(types, name)
      if (type === undefined) {
        throw new Error(
          `hino client: ${place} has no argument ${JSON.stringify(name)} in the schema file. Make the file again?`,
        )
      }
      const variable = `v${declared.length + 1}`
      declared.push(`$${variable}:${type}`)
      variables[variable] = value
      parts.push(`${name}:$${variable}`)
    }
    return parts.length === 0 ? '' : `(${parts.join(',')})`
  }

  const fieldsOf = (type: string, asked: unknown): string => {
    if (!isObject(asked))
      throw new Error(`hino client: what is asked of ${type} is an object with its fields.`)
    const parts: string[] = []
    for (const [key, value] of Object.entries(asked)) {
      if (key === '$' || isSkipped(value)) continue
      if (key === '$on') {
        if (!isObject(value)) throw new Error(`hino client: \`$on\` of ${type} is an object with its cases.`)
        for (const [name, fields] of Object.entries(value)) {
          if (!isSkipped(fields)) parts.push(`...on ${checked(name)}{${fieldsOf(name, fields)}}`)
        }
        continue
      }
      const colon = key.indexOf(':')
      const name = checked(key.slice(colon + 1))
      const alias = colon === -1 ? '' : `${checked(key.slice(0, colon))}:`
      const place = `${type}.${name}`
      // Two underscores are GraphQL's own, and `__typename` is the only such field that a type has.
      const unknown = name.startsWith('__') && name !== '__typename'
      if (value === true && !unknown) {
        parts.push(alias + name)
        continue
      }
      const field = own(own(schema.types, type), name)
      if (!unknown && !isObject(value)) {
        throw new Error(`hino client: ${place} is \`true\`, an object, or \`false\` to leave it out.`)
      }
      if (field === undefined || !isObject(value)) {
        throw new Error(
          `hino client: ${place}, with fields or arguments, is not in the schema file. Make the file again?`,
        )
      }
      const [target, types] = field
      const args = argumentsOf(value.$, types, place)
      if (target !== null) parts.push(`${alias}${name}${args}{${fieldsOf(target, value)}}`)
      else if (Object.keys(value).some((each) => each !== '$')) {
        throw new Error(`hino client: ${place} is a plain value and has no fields.`)
      } else parts.push(alias + name + args)
    }
    if (parts.length === 0) throw new Error(`hino client: no field of ${type} is asked for.`)
    return parts.join(' ')
  }

  const fields = fieldsOf(root, selection)
  const name = operationName === undefined ? '' : ` ${checked(operationName)}`
  return {
    query: `${kind}${name}${declared.length === 0 ? '' : `(${declared.join(',')})`}{${fields}}`,
    variables,
    ...(operationName !== undefined && { operationName }),
  }
}

type Answer = { data?: unknown; errors?: GraphqlFault[] }

const noAnswer = (response: Response): ClientError =>
  Object.assign(new ClientError(response.status, undefined, response), {
    message: 'The answer is not a GraphQL answer',
  })

const isAnswer = (body: unknown): body is Answer =>
  isObject(body) && (Array.isArray(body.errors) || ('data' in body && body.errors === undefined))

function resultOf({ data = null, errors = [] }: Answer, response: Response, partial: boolean): unknown {
  if (partial) return { data, errors }
  if (errors.length > 0) throw new GraphqlError(errors, data, response)
  return data
}

function parsed(text: string | undefined): unknown {
  try {
    return text === undefined ? undefined : JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The result in a JSON answer, or what a refusal throws. */
async function answered(response: Response, partial: boolean): Promise<unknown> {
  // A problem document may have `errors` of its own.
  const isProblem = /^application\/problem\+json/i.test(response.headers.get('content-type') ?? '')
  const isRead = isJson(response) && !isProblem
  if (response.ok) {
    const text = isRead ? await response.text() : undefined
    const body = parsed(text)
    // Whoever catches the error can still read it. An answer without one is not held twice.
    const unread = text === undefined ? response : new Response(text || null, response)
    if (!isAnswer(body)) throw noAnswer(unread)
    return resultOf(body, unread, partial)
  }
  const body = isRead ? parsed(await response.clone().text()) : undefined
  if (isAnswer(body) && body.errors) throw new GraphqlError(body.errors, body.data ?? null, response)
  throw new ClientError(response.status, await problemIn(response), response)
}

const FIRST_WAIT = 1000
const LONGEST_WAIT = 30_000
/** The longest time of a timer: a longer one ends at once. */
const LONGEST_TIMER = 2_147_483_647

function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    const timer = setTimeout(
      () => {
        signal?.removeEventListener('abort', stop)
        resolve()
      },
      Math.min(ms, LONGEST_TIMER),
    )
    signal?.addEventListener('abort', stop, { once: true })
  })
}

/**
 * A client for a GraphQL endpoint whose queries are objects: `createGraphqlClient(schema, { baseUrl })`, then
 * `await gql.query({ book: { $: { id: '7' }, title: true } })`. `schema` is in the file that
 * `createGraphqlTypes` of `hinojs/graphql` makes.
 */
export function createGraphqlClient<S>(
  schema: GraphqlSchema<S>,
  options: GraphqlClientOptions = {},
): GraphqlClient<S> {
  const send: FetchLike = options.fetch ?? ((input, init) => fetch(input, init))
  const url = `${(options.baseUrl ?? '').replace(/\/+$/, '')}/${(options.path ?? 'graphql').replace(/^\/+/, '')}`

  const requestFor = async (
    document: GraphqlDocument<unknown>,
    accept: string,
    { headers, signal }: GraphqlCallOptions,
  ): Promise<RequestInit> => {
    const defaults = typeof options.headers === 'function' ? await options.headers() : options.headers
    return {
      method: 'POST',
      headers: mergeHeaders({ accept, 'content-type': 'application/json' }, [defaults, headers]),
      body: JSON.stringify(document),
      signal,
    }
  }

  const run =
    (kind: 'query' | 'mutation') =>
    async (selection: unknown, call: GraphqlCallOptions = {}) => {
      const document = documentOf(schema, kind, selection, call.name)
      const accept = 'application/graphql-response+json, application/json;q=0.9'
      return answered(
        await (call.fetch ?? send)(url, await requestFor(document, accept, call)),
        call.partial === true,
      )
    }

  async function* listen(document: GraphqlDocument<unknown>, call: GraphqlStreamOptions) {
    const { signal, partial = false } = call
    const again = call.retry !== false
    const accept = 'text/event-stream, application/graphql-response+json;q=0.9, application/json;q=0.8'
    let delay = FIRST_WAIT
    // A URL or a header that no request can have fails for ever, and so does a server that was never there.
    let reached = false
    while (true) {
      signal?.throwIfAborted()
      let least = 0
      let response: Response | undefined
      const init = await requestFor(document, accept, call)
      try {
        response = await (call.fetch ?? send)(url, init)
        reached = true
      } catch (error) {
        signal?.throwIfAborted()
        if (!again || !reached) throw error
      }
      if (response?.status === 503 && again) {
        least = Number(response.headers.get('retry-after')) * 1000 || 0
        await response.body?.cancel().catch(() => {})
      } else if (response) {
        if (!response.ok || !/^text\/event-stream/i.test(response.headers.get('content-type') ?? '')) {
          yield await answered(response, partial)
          return
        }
        const messages = readMessages(response)
        try {
          while (true) {
            let step: Awaited<ReturnType<typeof messages.next>>
            try {
              step = await messages.next()
            } catch (error) {
              signal?.throwIfAborted()
              if (!again) throw error
              break
            }
            signal?.throwIfAborted()
            if (step.done) break
            const { event, data } = step.value
            if (event === 'complete') return
            if (event !== 'next' || data === undefined) continue
            delay = FIRST_WAIT
            const body = parsed(data)
            if (!isAnswer(body)) throw noAnswer(response)
            yield resultOf(body, response, partial)
          }
        } finally {
          // Leaving the loop, with `break` or an error, closes the connection.
          await messages.return(undefined)
        }
        if (!again) return
      }
      signal?.throwIfAborted()
      // A little less for some, so that the clients of a server that started again do not all come at once.
      await wait(Math.max(least, delay * (1 - 0.2 * Math.random())), signal)
      delay = Math.min(delay * 2, LONGEST_WAIT)
    }
  }

  return {
    query: run('query'),
    mutation: run('mutation'),
    subscription: (selection: unknown, call: GraphqlStreamOptions = {}) =>
      listen(documentOf(schema, 'subscription', selection, call.name), call),
    document: (kind: Kind, selection: unknown, name?: string) => documentOf(schema, kind, selection, name),
  } as unknown as GraphqlClient<S>
}
