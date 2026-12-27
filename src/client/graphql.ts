import type { GraphqlCode } from '../graphql/codes.js'
import { type OperationKind, operationOf, type TypedDocument } from './document.js'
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
/** What leaves a field out. `''` and `0` are what `slug && { ... }` and `count && { ... }` give. */
type Skip = false | null | undefined | '' | 0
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
export type Selection<T> = {
  [K in Own<T> | `${string}:${Own<T>}` | ([CasesOf<T>] extends [never] ? never : '$on')]?: K extends '$on'
    ? { [N in keyof CasesOf<T>]?: Selection<CasesOf<T>[N]> }
    : FieldOf<K> extends infer F extends Own<T>
      ? FieldSelection<T, F> | Skip
      : never
}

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
  [K in keyof S]: K extends '$' | '$on' ? never : [Extract<S[K], Skip>] extends [never] ? K : never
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

/** The arguments of a field, for a function that passes them on: `ArgumentsOf<Mutation, 'addToCart'>`. */
export type ArgumentsOf<T extends { $?: object }, F extends keyof NonNullable<T['$']>> = NonNullable<
  T['$']
>[F]

// TypeScript does not look for names that are too many in the value of a generic parameter, and what it says of a
// value that does not fit is hard to read. So the parameter has the type of the selection itself where that is right,
// and a text that says what is wrong where it is not: `Type 'true' is not assignable to type '"'prize' is not a field
// of Product"'`. The error is then at the wrong key.
//
// `P` is the type in such a text: its name, or the field that leads to it for a union or an interface, whose
// `__typename` has the names of its cases.
type PlaceOf<T, P extends string> = [CasesOf<T>] extends [never]
  ? T extends { __typename: infer N extends string }
    ? N
    : P
  : P
type IsAny<V> = 0 extends 1 & V ? true : false
type Text<K> = K extends string | number ? `${K}` : 'this'
type NoField<T, F, P extends string> = [CasesWith<T, F>] extends [never]
  ? `'${Text<F>}' is not a field of ${P}`
  : `'${Text<F>}' is a field of ${CasesWith<T, F>}, and not of ${P}: ask for it in $on`
type CasesWith<T, F> = [CasesOf<T>] extends [never]
  ? never
  : { [N in keyof CasesOf<T>]: F extends Own<CasesOf<T>[N]> ? Text<N> : never }[keyof CasesOf<T>]

/** `W` says what `A` is: `'last' is not an argument of Query.books`. */
type CheckInput<A, V, W extends string> = unknown extends A
  ? V
  : IsAny<V> extends true
    ? V
    : V extends readonly (infer E)[]
      ? NonNullable<A> extends readonly (infer B)[]
        ? CheckInput<B, E, W>[]
        : A
      : V extends object
        ? NonNullable<A> extends object
          ? NonNullable<A> & {
              [K in keyof V]: K extends keyof NonNullable<A>
                ? CheckInput<NonNullable<A>[K], V[K], W>
                : `'${Text<K>}' is not ${W}`
            }
          : A
        : A
type Needed<A> = { [K in keyof A]-?: {} extends Pick<A, K> ? never : K }[keyof A]
type NeedsArguments<N, P extends string> = `${P} needs the argument '${Text<N>}' in $`
type CheckArguments<A, V, P extends string> =
  IsAny<V> extends true
    ? V
    : V extends object
      ? [A] extends [never]
        ? { [K in keyof V]: `'${Text<K>}' is not an argument of ${P}` }
        : // One that is missing is told by `A` itself, which also gives the editor the names inside `$: {}`.
          A & {
            [K in keyof V]: K extends keyof A
              ? CheckInput<A[K], V[K], `in the argument '${Text<K>}' of ${P}`>
              : `'${Text<K>}' is not an argument of ${P}`
          }
      : V extends undefined
        ? [A] extends [never]
          ? V
          : {} extends A
            ? V
            : NeedsArguments<Needed<A>, P>
        : `$ of ${P} is an object with its arguments`

type CheckKey<T, K, V, P extends string> =
  FieldOf<K> extends Own<T> ? CheckField<T, FieldOf<K>, V, P> : NoField<T, FieldOf<K>, P>
/**
 * An error in `wide && { ... }` is always at the field, so there the text itself is given, and not a large type. A
 * selection of the type `Selection<Book>` leads to others like it without end, so it is compared as a whole.
 */
type CheckField<T, F extends Own<T>, V, P extends string> =
  IsAny<V> extends true
    ? V
    : [V] extends [Skip]
      ? V
      : IsOpen<Exclude<V, Skip>> extends true
        ? IsFor<FieldSelection<T, F>, V> extends true
          ? V
          : `What is given to ${P}.${F} is not a selection for it`
        : [Extract<V, Skip>] extends [never]
          ? CheckValue<T, F, V, `${P}.${F}`>
          : [V] extends [CheckValue<T, F, V, `${P}.${F}`>]
            ? V
            : Told<FaultsIn<CheckValue<T, F, Exclude<V, Skip>, `${P}.${F}`>, Exclude<V, Skip>>, `${P}.${F}`>
/** Every key is optional in a selection, so one of another type fits when only the values are compared. */
type IsFor<F, V> = [V] extends [F | Skip]
  ? [Exclude<keyof Exclude<V, Skip>, keyof F | '$'>] extends [never]
    ? true
    : false
  : false
/** Never `never`, which says nothing. */
type Told<M, P extends string> = [M] extends [never] ? `Something in ${P} does not fit` : M
type CheckValue<T, F extends Own<T>, V, P extends string> = V extends Skip
  ? V
  : [Unwrap<T[F]>] extends [Composite]
    ? V extends true
      ? `${P} is an object: ask for its fields with { ... }`
      : V extends object
        ? HasArguments<ArgsOf<T, F>, V> extends true
          ? CheckObject<Unwrap<T[F]>, ArgsOf<T, F>, V, P, PlaceOf<Unwrap<T[F]>, P>>
          : NeedsArguments<Needed<ArgsOf<T, F>>, P>
        : NoSelection<P>
    : V extends true
      ? HasArguments<ArgsOf<T, F>, {}> extends true
        ? V
        : NeedsArguments<Needed<ArgsOf<T, F>>, P>
      : V extends object
        ? [ArgsOf<T, F>] extends [never]
          ? `${P} is a plain value and has no fields: ask for it with true`
          : HasArguments<ArgsOf<T, F>, V> extends true
            ? {
                [K in keyof V]: K extends '$'
                  ? CheckArguments<ArgsOf<T, F>, V[K], P>
                  : `${P} is a plain value and has no field '${Text<K>}'`
              }
            : NeedsArguments<Needed<ArgsOf<T, F>>, P>
        : NoSelection<P>
type NoSelection<P extends string> = `${P} is true, an object, or false to leave it out`
/** Whether `$` is there, or is not needed. What is in it is looked at later. */
type HasArguments<A, V> = [A] extends [never]
  ? true
  : {} extends A
    ? true
    : V extends { $: unknown }
      ? true
      : false
/** `P` is the field, and `Q` the type that it leads to. The object has no name of its own: errors would print it. */
type CheckObject<T, A, V, P extends string, Q extends string> = (
  IsNothing<V> extends true
    ? V extends { $on: infer C }
      ? keyof C
      : 'nothing'
    : never
) extends infer Nothing
  ? // An empty `$on` is told at its own place.
    [Nothing] extends [never]
    ? { [K in keyof V]: K extends '$' ? CheckArguments<A, V[K], P> : CheckIn<T, V, K, Q> }
    : '$' extends keyof V
      ? // Not a text, which would take the names inside `$` from the editor.
        { [K in '$' & keyof V]: CheckArguments<A, V[K], P> } & { [N in `a field of ${Q}`]: true }
      : NoFields<Q>
  : never
type NoFields<P extends string> = `Ask for a field of ${P} here`
type CheckIn<T, S, K extends keyof S, P extends string> = K extends '$on'
  ? CheckCases<T, S, S[K], P>
  : true extends TwinClash<T, S, K>
    ? Clash<K, P>
    : CheckKey<T, K, S[K], P>
type Clash<
  K,
  P extends string,
> = `'${Text<NameOf<K>>}' of ${P} clashes with another '${Text<NameOf<K>>}' here: give it another name, such as 'other:${Text<FieldOf<K>>}'`
type CheckCases<T, S, C, P extends string> = C extends object
  ? [keyof C] extends [never]
    ? OneCase<T>
    : {
        [N in keyof C]: N extends keyof CasesOf<T>
          ? CheckCase<CasesOf<T>[N], C[N], RestOf<T, S, C, N>, Text<N>>
          : `'${Text<N>}' is not a case of ${P}`
      }
  : C extends undefined
    ? C
    : OneCase<T>
/** For `$on: {}`: the editor finds the names of the cases in it. */
type OneCase<T> = { [N in keyof CasesOf<T>]: { [M in N]: Selection<CasesOf<T>[N]> } }[keyof CasesOf<T>]
/** `Rest` is what else is asked of the same object, outside of the case and in the others. */
type CheckCase<T, S, Rest, P extends string> = S extends object
  ? IsNothing<S> extends true
    ? NoFields<P>
    : {
        [K in keyof S]: true extends (IsOpen<S> extends true ? never : FieldsClash<T, S, K, Rest>)
          ? Clash<K, P>
          : CheckIn<T, S, K, P>
      }
  : S extends undefined
    ? S
    : NoFields<P>
type CheckRoot<T, S, K extends Kind> = [T] extends [never]
  ? `The schema has no ${K}`
  : S extends object
    ? IsNothing<S> extends true
      ? NoFields<PlaceOf<T, K>>
      : {
          [F in keyof S]: K extends 'subscription'
            ? true extends NotAlone<S, F>
              ? 'A subscription asks for one field, which is not __typename'
              : CheckIn<T, S, F, PlaceOf<T, K>>
            : CheckIn<T, S, F, PlaceOf<T, K>>
        }
    : 'A selection is an object with fields'
/** For the names in the editor alone. `object` takes every selection, and then the check says what is wrong. */
type Hint<T> = object | ([T] extends [never] ? never : Selection<T>)
type Same<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false
/**
 * The type of a parameter for the selection `Q`. TypeScript finds `Q` in the first branch, which is never the one that
 * is taken, and the error in the last. `Q` is the hint itself where nothing is asked yet, as in
 * `Parameters<typeof gql.query>`.
 */
type Checked<T, Q, K extends Kind> = [Q] extends [null]
  ? Q
  : Same<Q, Hint<T>> extends true
    ? Selection<T>
    : CheckRoot<T, NoInfer<Q>, K>

/** Every text in the type `C` that a check gave for `V`. */
type FaultsIn<C, V> = C extends string
  ? C extends Skip
    ? never
    : C
  : C extends object
    ? IsOpen<C> extends true
      ? never
      : {
          [K in keyof C]-?: K extends keyof V
            ? K extends '$'
              ? V[K] extends C[K]
                ? never
                : C[K] extends string
                  ? C[K]
                  : ArgumentFaults<C[K], V[K]>
              : FaultsIn<C[K], V[K]>
            : `Ask for ${Text<K>} here`
        }[keyof C]
    : never
type ArgumentFaults<C, V> =
  | (Exclude<Needed<C>, keyof V> extends infer N
      ? N extends string
        ? `The argument '${N}' is missing`
        : never
      : never)
  | {
      [K in keyof V]-?: K extends keyof C
        ? V[K] extends C[K]
          ? never
          : C[K] extends `'${string}' is not an argument of ${string}`
            ? C[K]
            : `The argument '${Text<K>}' has another type`
        : never
    }[keyof V]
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
/** Whether no field is asked for, in a case either. */
type IsNothing<S> =
  IsOpen<S> extends true
    ? false
    : [Asked<S>] extends [never]
      ? S extends { $on: infer C }
        ? [{ [N in keyof C]: C[N] extends Skip ? never : N }[keyof C]] extends [never]
          ? true
          : false
        : true
      : false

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

type Kind = OperationKind
type Root<S, K extends Kind> = S extends { [Each in K]: infer T } ? T : never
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
  /**
   * The name of the operation, for the server's log and traces. A document has its own: with `send` and `listen` this
   * says which one is meant, when there are several.
   */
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

type PartlyAnswered<T> = { data: T | null; errors: GraphqlFault[] }
/** Both, when only the run time knows whether `partial` is set. */
type Answered<T, O> = O extends { partial: true }
  ? PartlyAnswered<T>
  : 'partial' extends keyof O
    ? true extends O['partial']
      ? T | PartlyAnswered<T>
      : T
    : T
/** `All` for the options that a call was given. Where one of its names is no option, that is an error. */
type Checking<O, All> = O extends unknown
  ? [Exclude<keyof O, keyof All>] extends [never]
    ? All
    : { [K in keyof O]: K extends keyof All ? O[K] : `'${Text<K>}' is not an option of this call` }
  : never
/**
 * What comes after the selection. `A` is the list of what was given, and not the options themselves: TypeScript takes
 * the `undefined` out of the type of an optional parameter, and then `wide ? { partial: true } : undefined` would
 * look like `partial: true`.
 */
type Rest<A extends unknown[], All> = [A] extends [null]
  ? A
  : A extends []
    ? [options?: All]
    : [options?: Checking<A[0], All>]
/** The variables can be left out when the document needs none. */
type DocumentRest<V, A extends unknown[], All> = [A] extends [null]
  ? [variables: V, ...options: A]
  : {} extends V
    ? [variables?: NoVariables<V> | undefined, ...options: Rest<A, All>]
    : [variables: V, ...options: Rest<A, All>]
/** A document without variables takes `{}` only, so that the options are not given in the place of the variables. */
type NoVariables<V> = unknown extends V ? V : [keyof V] extends [never] ? { [name: string]: never } : V

// `const` keeps `true` from becoming `boolean`, which would read as "maybe asked". There is one signature for each
// method: with two, TypeScript starts every error with "No overload matches this call".
export interface GraphqlClient<S> {
  query<const Q extends Hint<Root<S, 'query'>>, const A extends [options?: GraphqlCallOptions] = []>(
    selection: Checked<Root<S, 'query'>, Q, 'query'>,
    ...options: Rest<A, GraphqlCallOptions>
  ): Promise<Answered<ResultOf<Root<S, 'query'>, Q>, A[0]>>
  mutation<const Q extends Hint<Root<S, 'mutation'>>, const A extends [options?: GraphqlCallOptions] = []>(
    selection: Checked<Root<S, 'mutation'>, Q, 'mutation'>,
    ...options: Rest<A, GraphqlCallOptions>
  ): Promise<Answered<ResultOf<Root<S, 'mutation'>, Q>, A[0]>>
  /** Sent when the loop asks for its first event, and again when the server cut the stream before its end. */
  subscription<
    const Q extends Hint<Root<S, 'subscription'>>,
    const A extends [options?: GraphqlStreamOptions] = [],
  >(
    selection: Checked<Root<S, 'subscription'>, Q, 'subscription'>,
    ...options: Rest<A, GraphqlStreamOptions>
  ): AsyncIterable<Answered<ResultOf<Root<S, 'subscription'>, Q>, A[0]>>
  /** What would be sent, for a client with a cache of its own. Sends nothing. */
  document<K extends Kind, const Q extends Hint<Root<S, K>>>(
    kind: K,
    selection: Checked<Root<S, K>, Q, K>,
    name?: string,
  ): GraphqlDocument<ResultOf<Root<S, K>, Q>>
  /**
   * Sends a query or a mutation that another tool made, such as `graphql()` of gql.tada. The types of the answer and
   * of the variables are those of the document.
   */
  send<R, V, const A extends [options?: GraphqlCallOptions] = []>(
    document: TypedDocument<R, V>,
    ...rest: DocumentRest<NoInfer<V>, A, GraphqlCallOptions>
  ): Promise<Answered<R, A[0]>>
  /** The same for a subscription. It is sent and sent again as one of `subscription` is. */
  listen<R, V, const A extends [options?: GraphqlStreamOptions] = []>(
    document: TypedDocument<R, V>,
    ...rest: DocumentRest<NoInfer<V>, A, GraphqlStreamOptions>
  ): AsyncIterable<Answered<R, A[0]>>
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether a value leaves the field out: what `wide && { ... }` gives when `wide` is `false`, `''`, `0` or nothing. */
const isSkipped = (value: unknown): boolean => !value

/** What an object has itself, and not what every object has, such as `constructor`. */
const own = <T>(from: Record<string, T> | undefined, name: string): T | undefined =>
  from !== undefined && Object.hasOwn(from, name) ? from[name] : undefined

/** A selection may be built from what a user typed, which must not add text to the query. */
function checked(name: string): string {
  if (/^[_A-Za-z][_0-9A-Za-z]*$/.test(name)) return name
  throw new Error(`hino client: ${JSON.stringify(name)} is not a name in GraphQL.`)
}

/** What is sent, and where `__typename` was asked only because nothing else was. */
type Made = { document: GraphqlDocument<never>; empty: string[][] }

function documentOf(
  schema: GraphqlSchema,
  kind: Kind,
  selection: unknown,
  operationName: string | undefined,
): Made {
  const root = schema[kind]
  if (root === undefined) throw new Error(`hino client: the schema file has no ${kind}. Make the file again?`)
  const variables: Record<string, unknown> = {}
  const declared: string[] = []
  // Each by its path in the answer. Two cases may lead to one object, and the user may ask for `__typename` in one.
  const empty: string[][] = []
  const named = new Set<string>()

  const argumentsOf = (args: unknown, types: Record<string, string> | undefined, place: string): string => {
    if (args === undefined) return ''
    if (!isObject(args)) throw new Error(`hino client: \`$\` of ${place} is an object with its arguments.`)
    const parts: string[] = []
    for (const [name, value] of Object.entries(args)) {
      if (value === undefined) continue
      const type = own(types, name)
      if (type === undefined) {
        const known = Object.keys(types ?? {}).join(', ') || 'none'
        throw new Error(
          `hino client: ${place} has no argument ${JSON.stringify(name)}. Its arguments: ${known}.`,
        )
      }
      const variable = `v${declared.length + 1}`
      declared.push(`$${variable}:${type}`)
      variables[variable] = value
      parts.push(`${name}:$${variable}`)
    }
    return parts.length === 0 ? '' : `(${parts.join(',')})`
  }

  /** The fields of an object, or `''` when every one was left out. */
  const partsOf = (type: string, asked: unknown, path: string[]): string => {
    if (!isObject(asked))
      throw new Error(`hino client: what is asked of ${type} is an object with its fields.`)
    if (Object.keys(asked).every((key) => key === '$')) {
      throw new Error(`hino client: no field of ${type} is asked for.`)
    }
    const parts: string[] = []
    for (const [key, value] of Object.entries(asked)) {
      if (key === '$' || isSkipped(value)) continue
      if (key === '$on') {
        if (!isObject(value)) throw new Error(`hino client: \`$on\` of ${type} is an object with its cases.`)
        for (const [name, fields] of Object.entries(value)) {
          if (isSkipped(fields)) continue
          const inCase = partsOf(checked(name), fields, path)
          if (inCase !== '') parts.push(`...on ${name}{${inCase}}`)
        }
        continue
      }
      const colon = key.indexOf(':')
      const name = checked(key.slice(colon + 1))
      const alias = colon === -1 ? '' : `${checked(key.slice(0, colon))}:`
      const place = `${type}.${name}`
      const at = [...path, colon === -1 ? name : key.slice(0, colon)]
      if (at.at(-1) === '__typename') named.add(at.join('.'))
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
      if (target !== null) parts.push(`${alias}${name}${args}{${fieldsOf(target, value, at)}}`)
      else if (Object.keys(value).some((each) => each !== '$')) {
        throw new Error(`hino client: ${place} is a plain value and has no fields.`)
      } else parts.push(alias + name + args)
    }
    return parts.join(' ')
  }
  /** GraphQL has no object without a field. The object itself is still asked for: it may be null, or be refused. */
  const fieldsOf = (type: string, asked: unknown, path: string[]): string => {
    const parts = partsOf(type, asked, path)
    if (parts !== '') return parts
    if (kind === 'subscription' && path.length === 0) {
      throw new Error(`hino client: no field of ${type} is asked for.`)
    }
    empty.push(path)
    return '__typename'
  }

  const fields = fieldsOf(root, selection, [])
  const name = operationName === undefined ? '' : ` ${checked(operationName)}`
  return {
    document: {
      query: `${kind}${name}${declared.length === 0 ? '' : `(${declared.join(',')})`}{${fields}}`,
      variables,
      ...(operationName !== undefined && { operationName }),
    },
    empty: empty.filter((path) => !named.has([...path, '__typename'].join('.'))),
  }
}

/** Takes the `__typename` of `documentOf` out of an answer. */
function clean(data: unknown, path: string[], at = 0): void {
  if (Array.isArray(data)) for (const each of data) clean(each, path, at)
  else if (isObject(data)) {
    if (at === path.length) delete data.__typename
    else clean(own(data, path[at]!), path, at + 1)
  }
}

type Answer = { data?: unknown; errors?: GraphqlFault[] }

const noAnswer = (response: Response): ClientError =>
  Object.assign(new ClientError(response.status, undefined, response), {
    message: 'The answer is not a GraphQL answer',
  })

const isAnswer = (body: unknown): body is Answer =>
  isObject(body) && (Array.isArray(body.errors) || ('data' in body && body.errors === undefined))

/** How an answer is given back: with its errors or not, and what is taken out of it. */
type Form = { partial: boolean; empty: string[][] }

function resultOf(
  { data = null, errors = [] }: Answer,
  response: Response,
  { partial, empty }: Form,
): unknown {
  for (const path of empty) clean(data, path)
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
async function answered(response: Response, form: Form): Promise<unknown> {
  // A problem document may have `errors` of its own.
  const isProblem = /^application\/problem\+json/i.test(response.headers.get('content-type') ?? '')
  const isRead = isJson(response) && !isProblem
  if (response.ok) {
    const text = isRead ? await response.text() : undefined
    const body = parsed(text)
    // Whoever catches the error can still read it. An answer without one is not held twice.
    const unread = text === undefined ? response : new Response(text || null, response)
    if (!isAnswer(body)) throw noAnswer(unread)
    return resultOf(body, unread, form)
  }
  const body = isRead ? parsed(await response.clone().text()) : undefined
  if (isAnswer(body) && body.errors) {
    for (const path of form.empty) clean(body.data, path)
    throw new GraphqlError(body.errors, body.data ?? null, response)
  }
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

/** A client that was made without the file of the schema: it sends the documents of other tools. */
export type GraphqlDocumentClient = Pick<GraphqlClient<unknown>, 'send' | 'listen'>

const isSchema = (value: unknown): value is GraphqlSchema =>
  isObject(value) && typeof value.query === 'string' && isObject(value.types)

/**
 * A client for a GraphQL endpoint whose queries are objects: `createGraphqlClient(schema, { baseUrl })`, then
 * `await gql.query({ book: { $: { id: '7' }, title: true } })`. `schema` is in the file that
 * `createGraphqlTypes` of `hinojs/graphql` makes.
 *
 * Without `schema`, `createGraphqlClient({ baseUrl })` gives a client with `send` and `listen` only, for a project
 * whose queries are all documents of another tool, such as gql.tada.
 */
export function createGraphqlClient<S>(
  schema: GraphqlSchema<S>,
  options?: GraphqlClientOptions,
): GraphqlClient<S>
export function createGraphqlClient(options?: GraphqlClientOptions): GraphqlDocumentClient
export function createGraphqlClient<S>(
  first?: GraphqlSchema<S> | GraphqlClientOptions,
  second?: GraphqlClientOptions,
): GraphqlClient<S> | GraphqlDocumentClient {
  const given = isSchema(first) ? first : undefined
  const options: GraphqlClientOptions = (given ? second : (first as GraphqlClientOptions | undefined)) ?? {}
  const fetcher: FetchLike = options.fetch ?? ((input, init) => fetch(input, init))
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

  const ask = async ({ document, empty }: Made, call: GraphqlCallOptions) => {
    const accept = 'application/graphql-response+json, application/json;q=0.9'
    return answered(await (call.fetch ?? fetcher)(url, await requestFor(document, accept, call)), {
      partial: call.partial === true,
      empty,
    })
  }

  async function* stream({ document, empty }: Made, call: GraphqlStreamOptions) {
    const { signal } = call
    const form = { partial: call.partial === true, empty }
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
        response = await (call.fetch ?? fetcher)(url, init)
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
          yield await answered(response, form)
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
            yield resultOf(body, response, form)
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

  // The options are the third argument. As the second they would be sent as variables, and `fetch` would not be used.
  const variablesOf = (variables: unknown, method: string): unknown => {
    if (
      isObject(variables) &&
      (typeof variables.fetch === 'function' || variables.signal instanceof AbortSignal)
    ) {
      throw new Error(
        `hino client: the second argument of ${method}() is the variables, and it has the options. ` +
          `Write ${method}(document, {}, options).`,
      )
    }
    return variables
  }
  const documents = {
    send: async (document: TypedDocument, variables?: unknown, call: GraphqlCallOptions = {}) =>
      ask(
        { document: operationOf(document, variablesOf(variables, 'send'), call.name, 'send'), empty: [] },
        call,
      ),
    listen: (document: TypedDocument, variables?: unknown, call: GraphqlStreamOptions = {}) =>
      stream(
        { document: operationOf(document, variablesOf(variables, 'listen'), call.name, 'listen'), empty: [] },
        call,
      ),
  }
  if (!given) return documents as unknown as GraphqlDocumentClient
  const schema: GraphqlSchema = given
  return {
    query: async (selection: unknown, call: GraphqlCallOptions = {}) =>
      ask(documentOf(schema, 'query', selection, call.name), call),
    mutation: async (selection: unknown, call: GraphqlCallOptions = {}) =>
      ask(documentOf(schema, 'mutation', selection, call.name), call),
    subscription: (selection: unknown, call: GraphqlStreamOptions = {}) =>
      stream(documentOf(schema, 'subscription', selection, call.name), call),
    document: (kind: Kind, selection: unknown, name?: string) =>
      documentOf(schema, kind, selection, name).document,
    ...documents,
  } as unknown as GraphqlClient<S>
}
