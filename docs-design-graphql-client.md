# Design: M45 part 7, GraphQL types for the front end

A file made from the schema, and typed queries in `hinojs/client`. Design only; nothing in the repository was
changed. Branch `m45-5` (parts 4 and 5 built). Written on 2026-12-27.

## 0. What was checked, and how

| Claim | Checked against |
| --- | --- |
| `printSchema`, `isRequiredArgument`, `isRequiredInputField`, `isCompositeType`, `isAbstractType`, `isLeafType`, `getPossibleTypes`, `getTypeMap`, `isOneOf`, `TypedQueryDocumentNode` exist in graphql 16.15.0 | `node_modules/graphql/utilities/index.d.ts`, `type/definition.d.ts`, `type/schema.d.ts`, `utilities/typedQueryDocumentNode.d.ts` |
| `String(type)` of a GraphQL type is its text (`[ID!]!`) | from memory of graphql-js; **the builder checks it in a test** |
| gql.tada needs a package, a plugin entry in `tsconfig.json`, a schema file and a generated `graphql-env.d.ts`. **TypeScript 7 does not load plugins**: the editor needs the GraphQLSP extension or a proxy language server, which "doesn't support Windows yet", and `tsc` reports no GraphQL mistakes, so `gql-tada check` runs beside it | `website/get-started/installation.md` on `main` of `0no-co/gql.tada`, fetched 2026-12-27 (lines 41-75, 377-421) |
| genql: a CLI (`genql --schema ./schema.graphql --output ./generated`) writes a client; arguments are `__args`, all plain fields `__scalar` | README on `master` of `remorses/genql`, fetched 2026-12-27. Its pages on unions, aliases and subscriptions were **not** reached |
| Zeus: a CLI writes a client; arguments are a pair `[ {args}, {fields} ]`, variables are `$('id', 'String!')` | README on `master` of `graphql-editor/graphql-zeus`, fetched 2026-12-27 |
| Apollo (3.2 and later), urql (1.11 and later), graphql-request take a typed document | README of `dotansimha/graphql-typed-document-node`, fetched 2026-12-27. Not tried |
| GraphQL Code Generator: a `codegen.ts`, `@graphql-codegen/cli` with a preset, and a watcher that runs again for each changed query | **from memory**: its pages gave 404 at the paths tried |
| An event with `data:` and nothing behind it is an event with the empty string as data | the HTML standard, `server-sent-events.html`, fetched 2026-12-27: the check for an empty buffer comes before the last line feed is removed |
| The types of section 4 compile, give the results shown, and refuse the mistakes listed | a prototype checked with the repository's `tsc` 7.1.2 (17 positive and 14 negative cases, no error). Not kept: section 4 has the code |
| Time of the type checker | the same types over a made schema of 300 object types (12 fields each, 4 of them objects, 2 with arguments), a `Query` of 600 fields, a union of 30, and 100 queries four levels deep with an alias and a union: **0.59 s** check time, 1.6 million instantiations, 86 MB, `tsc` 7.1.2. Not measured with TypeScript 5 or 6, and completion in an editor was not looked at |

The server's side was read in `src/graphql/request.ts` (which answer for which `Accept`), `subscriptions.ts`
(`COMPLETE` is `event: complete\ndata:\n\n`), `errors.ts` (`GraphqlCode`), and the client in `src/client/index.ts`.
Hino has no CLI of its own (`package.json` has no `bin`): the manifest of `hinojs/client` is a function, and the
application writes its result to a file in a script of three lines (`docs/client.md`, "The manifest").

## 1. Decisions in one place

1. **Hino builds three small things and no more**: a function that turns a `GraphQLSchema` into the text of one
   TypeScript file; some 40 lines of types that infer the answer of a query written as an object; and a client of
   some 250 lines that turns the object into GraphQL text with variables and reads the answer. Why not one of the
   tools is in section 2.
2. **One file, `graphql-schema.ts`, and not `graphql-types.d.ts`** as the plan has it. Arguments go as variables,
   and a variable needs its GraphQL type (`$v1: ID!`) in the text. A `.d.ts` is gone at run time, so the file also
   has a small constant with those types. It is the manifest of `hinojs/client` again, for GraphQL.
3. **The generator is `createGraphqlTypes(schema, options)` in `hinojs/graphql`. It returns text and writes no
   file**, as `createClientManifest` returns an object. The schema's own text is `printSchema(schema)` of `graphql`;
   Hino adds nothing for it.
4. **No path on the server that answers with the file.** The plan had one "in development, never in production".
   The core does not know what production is (M44 found that for introspection, part 1 for `uiInProduction`). The
   guide shows a controller of six lines that the application adds where it knows that it develops.
5. **The client is `createGraphqlClient(schema, options)`, exported from `hinojs/client`**, a function of its own
   and not `client.graphql` as the plan's example has it: `createClient` is a proxy whose every name is a group of
   controllers, and its types come from controller classes.
6. **Spellings**: `$` for arguments, `'name:field'` for an alias, `$on` for the cases of a union or interface. A
   fragment is a constant that is spread. `@include`/`@skip` is a value that is `false` or `undefined`. All five are
   in the types and were tried.
7. **A scalar of the application is `unknown` on the client unless `scalars` names its type**, and nobody turns the
   text into a value: the type is what JSON carries, as `Jsonify` does for a route.
8. **`data` with `errors`: the call throws a `GraphqlError`** that has both. With `{ partial: true }` it returns
   `{ data, errors }` instead. A refused field is `null` in the type already, because the schema says so.
9. **Subscriptions: `subscription()` returns an async iterable**, over the `graphql-sse` stream of part 5, and comes
   again when the server cut the stream without `complete`.
10. **`readEvents` stays as it is for `@Sse()`**: the empty string for `data:` is what the standard says. The
    GraphQL client reads the events one step lower, with their names, and ends at `complete`.
11. **Other clients**: `document()` gives the text and the variables. TanStack Query needs nothing (it takes any
    function that returns a promise). No `TypedDocumentNode` from Hino; the guide says nothing about Apollo or urql
    until part 8 has tried one.
12. **Left out, each with its reason in section 9**: all plain fields at once, parsing of scalars, GraphQL's own
    fragments and directives, `graphql-ws`, a helper that writes the file, a name for the file's exports.

## 2. Why Hino builds this, said plainly

- **gql.tada** keeps GraphQL's text, which is its strength, and parses it inside the type checker. Its own
  documentation says that on TypeScript 7 the plugin is not loaded: the editor needs another language server, which
  does not run on Windows yet, and the command line needs `gql-tada check` beside `tsc`. Hino is on TypeScript 7.1.2
  and is developed on Windows. That is the burden the plan names, and it got heavier.
- **GraphQL Code Generator** (from memory) makes types from each query's text: a configuration, plugins and a
  watcher that runs when a query changes. The types are exact; the setup is the cost.
- **genql and Zeus** do what this design does, a query as an object, and are the closest. Each is a CLI that writes
  a whole client into the front end, with its own `fetch`, its own errors and its own way for subscriptions. A front
  end of Hino would then have two clients with two sets of options, no `GraphqlCode`, and nothing that reads the
  stream of part 5 (not checked for either; their pages on subscriptions were not reached).
- **What is Hino's own and small**: the server has the schema as an object, so the file is one function call and
  always the same for the same schema; and the client shares `baseUrl`, `headers`, `fetch`, `ClientError` and the
  reader of events with `hinojs/client`. The types are 40 lines because the file describes itself (section 3).
- **What Hino does not build**: a parser of query text, types from text, a cache, hooks for a framework. Whoever
  wants GraphQL's text uses gql.tada or the Code Generator with `schema.graphql`, which the same script writes.
- **The cost stays what the plan says**: a query cannot be pasted from GraphiQL. The other way (write the file that
  gql.tada reads) is not taken, because of the first point.

## 3. The file

`createGraphqlTypes(schema, { scalars })` returns this text. Types keep the order of the schema, so the same
schema gives the same bytes. Lines end with `\n`. Style: two spaces, single quotes, no semicolons.

```ts no-check
// Made by createGraphqlTypes() of hinojs/graphql from the schema. Do not edit: run the script again.
import type { GraphqlSchema } from 'hinojs/client'

export type DateTime = string // from `scalars`; a scalar that is not named there is `unknown`
export type Role = 'READER' | 'LIBRARIAN'

export interface BookInput {
  title: string
  /** The description of the schema, when it has one. */
  year?: number | null
}

export interface Book {
  __typename: 'Book'
  id: string
  title: string
  year: number | null
  author: Author
  reviews: Review[]
  /** The arguments of the fields. Not in an answer. */
  $?: { reviews: { first: number; after?: string | null } }
}

export interface Author { __typename: 'Author'; id: string; name: string; books: Book[] }
export interface Review { __typename: 'Review'; stars: number; text: string | null; at: DateTime }

/** An interface: its own fields, and the types that can stand for it. */
export interface Node {
  __typename: 'Book' | 'Author'
  id: string
  /** The types that this can be. Not in an answer. */
  $on?: { Book: Book; Author: Author }
}

/** A union has no fields of its own. */
export interface Hit { __typename: 'Book' | 'Author'; $on?: { Book: Book; Author: Author } }

export interface Query {
  __typename: 'Query'
  book: Book | null
  books: Book[]
  search: Hit[]
  $?: { book: { id: string }; books: { first?: number | null }; search: { text: string } }
}
export interface Mutation { __typename: 'Mutation'; addBook: Book | null; $?: { addBook: { input: BookInput } } }
export interface Subscription { __typename: 'Subscription'; reviewAdded: Review; $?: { reviewAdded: { bookId: string } } }

export interface Schema { query: Query; mutation: Mutation; subscription: Subscription }

/** What the client needs at run time: where each field leads, and the type of each argument. */
export const schema: GraphqlSchema<Schema> = {
  query: 'Query',
  mutation: 'Mutation',
  subscription: 'Subscription',
  types: {
    Book: { author: ['Author'], reviews: ['Review', { first: 'Int!', after: 'String' }] },
    Author: { books: ['Book'] },
    Query: { book: ['Book', { id: 'ID!' }], books: ['Book', { first: 'Int' }], search: ['Hit', { text: 'String!' }] },
    Mutation: { addBook: ['Book', { input: 'BookInput!' }] },
    Subscription: { reviewAdded: ['Review', { bookId: 'ID!' }] },
  },
}
```

Rules of the generator:

- **Names.** GraphQL's names are TypeScript's, but `$` is in none, so `$` and `$on` cannot be fields. Types whose
  name starts with `__` are left out. A type named `Schema`, `schema` or `GraphqlSchema`, or one that TypeScript
  refuses as the name of an interface (`string`, `number`, `boolean`, `object`, `symbol`, `bigint`, `any`,
  `unknown`, `never`, `void`, `null`, `undefined`), stops the function with an error that names it.
- **Scalars.** `ID` and `String` are `string`, `Int` and `Float` `number`, `Boolean` `boolean`, written in place.
  Every other scalar is `export type Name = <text of scalars[Name]>`, or `unknown`. A name in `scalars` that the
  schema does not have is an error.
- **Output fields.** `T!` is `T`, `T` is `T | null`, `[T!]!` is `T[]`, `[T]` is `(T | null)[] | null`. Never `?`.
- **Arguments and input fields.** The same, and optional (`?`) when `isRequiredArgument` /
  `isRequiredInputField` says no, which includes one with a default. A `@oneOf` input has all fields optional, and a
  comment says that exactly one is given.
- **Object types** get `__typename: 'Name'`; an interface or a union the names of `schema.getPossibleTypes()` and
  `$on` with them. `$` only when a field has arguments.
- **`Schema`** has `mutation` and `subscription` only when the schema does, and so has the constant.
- **The constant** has, for each object and interface type, the fields that have arguments or lead to an object,
  interface or union: `[name of that type, or null for a plain value, { argument: text of its type }?]`. A field
  that is plain and has no arguments is not in it, and a type with no such field is not in it.
- **Comments.** A description becomes a JSDoc comment, with `*/` written as `*\/`; a deprecation becomes
  `@deprecated <reason>`.

**What the file shows.** The types vanish in the bundle. The constant does not: the names of the types, of the
fields with arguments and of the fields that lead further are in the page, for the whole schema, as the paths of
all routes are in the manifest. The guide says so, in the place where it says that the schema is closed.

## 4. The types (in `src/client/graphql.ts`)

Tried as they stand. `T` is always a type of the file; the file describes itself (`$`, `$on`, `__typename`), so no
type needs the schema as a parameter.

```ts no-check
type Composite = { __typename: string }
type Unwrap<T> = T extends null | undefined ? never : T extends readonly (infer U)[] ? Unwrap<U> : T
type Wrap<T, R> = T extends null | undefined ? T : T extends readonly (infer U)[] ? Wrap<U, R>[] : R
type ArgsOf<T, K> = T extends { $?: infer A } ? (K extends keyof NonNullable<A> ? NonNullable<A>[K] : never) : never
type CasesOf<T> = T extends { $on?: infer C } ? NonNullable<C> : never
type Skip = false | null | undefined
type WithArgs<A> = [A] extends [never] ? {} : {} extends A ? { $?: A } : { $: A }
type FieldSelection<T, K extends keyof T> = [Unwrap<T[K]>] extends [Composite]
  ? Selection<Unwrap<T[K]>> & WithArgs<ArgsOf<T, K>>
  : [ArgsOf<T, K>] extends [never] ? true
    : {} extends ArgsOf<T, K> ? true | { $?: ArgsOf<T, K> } : { $: ArgsOf<T, K> }
type Own<T> = Exclude<keyof T, '$' | '$on'> & string

/** What may be asked of `T`. */
export type Selection<T> = { [K in Own<T>]?: FieldSelection<T, K> | Skip } & {
  [K in Own<T> as `${string}:${K}`]?: FieldSelection<T, K> | Skip
} & ([CasesOf<T>] extends [never] ? {} : { $on?: { [N in keyof CasesOf<T>]?: Selection<CasesOf<T>[N]> } })

type FieldOf<K> = K extends `${string}:${infer F}` ? F : K
type NameOf<K> = K extends `${infer A}:${string}` ? A : K
type Simplify<T> = { [K in keyof T]: T[K] } & {}
type Asked<S> = { [K in keyof S]: K extends '$' | '$on' ? never : S[K] extends Skip ? never : K }[keyof S]
type Sure<S> = {
  [K in keyof S]: K extends '$' | '$on' ? never
    : Skip extends S[K] ? never : undefined extends S[K] ? never : false extends S[K] ? never : K
}[keyof S]
type Value<T, S> = [Unwrap<T>] extends [Composite] ? Wrap<T, ResultOf<Unwrap<T>, S>> : T
type Plain<T, S> = Simplify<
  { [K in Asked<S> & Sure<S> as NameOf<K>]: FieldOf<K> extends keyof T ? Value<T[FieldOf<K>], S[K]> : never } & {
    [K in Exclude<Asked<S>, Sure<S>> as NameOf<K>]?: FieldOf<K> extends keyof T
      ? Value<T[FieldOf<K>], Exclude<S[K], Skip>> : never
  }
>

/** What the selection `S` of `T` answers. */
export type ResultOf<T, S> = S extends { $on: infer C }
  ? T extends { __typename: infer N extends string }
    ? { [M in N]: Simplify<Plain<Omit<T, '__typename'> & { __typename: M }, S> &
        (M extends keyof C ? (M extends keyof CasesOf<T> ? ResultOf<CasesOf<T>[M], C[M]> : {}) : {})> }[N]
    : never
  : Plain<T, S>

// A generic parameter gets no check for a name that is not there. This gives `never` to each such name.
type ExactInput<A, V> = V extends readonly (infer E)[]
  ? (A extends readonly (infer B)[] ? ExactInput<B, E>[] : V)
  : V extends object ? { [K in keyof V]: K extends keyof NonNullable<A> ? ExactInput<NonNullable<A>[K], V[K]> : never } : V
type CheckKey<T, K, V> = K extends '$on'
  ? { [N in keyof V]: N extends keyof CasesOf<T> ? Check<CasesOf<T>[N], V[N]> : never }
  : FieldOf<K> extends Own<T> ? CheckField<T, FieldOf<K>, V> : never
type CheckField<T, F extends keyof T, V> = V extends object
  ? { [K in keyof V]: K extends '$' ? ExactInput<ArgsOf<T, F>, V[K]>
      : [Unwrap<T[F]>] extends [Composite] ? CheckKey<Unwrap<T[F]>, K, V[K]> : never }
  : V
type Check<T, S> = { [K in keyof S]: CheckKey<T, K, S[K]> }

// Every method has this form. `const` keeps `true` from becoming `boolean`, which would read as "maybe asked".
// query<const S extends Selection<Q>>(selection: S & Check<Q, S>, options?): Promise<ResultOf<Q, S>>
```

Two things the prototype taught, and the builder keeps:

- `Check` must not have `unknown` for any key. When a selection does not fit `Selection<T>` at all (a `$on` with
  only unknown cases is such a one, since all its keys are optional), TypeScript takes the constraint for `S`, and
  an `unknown` then lets the mistake through with a wrong answer type and no error.
- The check is in the parameter (`S & Check<Q, S>`), not in the constraint: the constraint gives the editor its
  names, the intersection gives the errors.

## 5. The public API, with one whole example

Server, `hinojs/graphql` (new export):

```ts no-check
export interface GraphqlTypesOptions {
  /** The TypeScript type of each scalar of your own, as text: `{ DateTime: 'string' }`. Default `unknown`. */
  scalars?: Record<string, string>
}
/** The text of a TypeScript file for a front end: the types of the schema, and what `createGraphqlClient` reads. */
export function createGraphqlTypes(schema: GraphQLSchema, options?: GraphqlTypesOptions): string
```

Client, `hinojs/client` (new exports; `ClientError` and `ClientOptions` are there today):

```ts no-check
export type GraphqlSchema<S = unknown> = {
  query: string
  mutation?: string
  subscription?: string
  types: Record<string, Record<string, readonly [type: string | null, args?: Record<string, string>]>>
  /** Only a type: which file this is. */
  readonly '~schema'?: S
}
export type { GraphqlCode } // the union of src/graphql, from a file without imports
export interface GraphqlFault {
  message: string
  path?: (string | number)[]
  locations?: { line: number; column: number }[]
  extensions?: { code?: GraphqlCode | (string & {}); status?: number; [key: string]: unknown }
}
/** The answer has `errors`. `data` is what was answered beside them, and `code` that of the first error. */
export class GraphqlError extends ClientError {
  readonly errors: GraphqlFault[]
  readonly data: unknown
  readonly code: GraphqlCode | (string & {}) | undefined
}
export interface GraphqlClientOptions extends Omit<ClientOptions, 'WebSocket'> {
  /** The path of the endpoint, with the app's prefix. Default `/graphql`. */
  path?: string
}
export interface GraphqlCallOptions {
  signal?: AbortSignal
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
export interface GraphqlDocument<R> { query: string; variables: Record<string, unknown>; operationName?: string; readonly '~result'?: R }

export interface GraphqlClient<S> {
  query<const Q extends Selection<Root<S, 'query'>>>(selection: Q & Check<...>, options?: GraphqlCallOptions & { partial?: false }): Promise<ResultOf<Root<S, 'query'>, Q>>
  query<const Q ...>(selection, options: GraphqlCallOptions & { partial: true }): Promise<{ data: ResultOf<...> | null; errors: GraphqlFault[] }>
  mutation(...)      // the same two forms over S['mutation']
  subscription(...)  // the same two forms, with GraphqlStreamOptions, returning AsyncIterable<...>
  document<const Q ...>(kind: 'query' | 'mutation' | 'subscription', selection, name?: string): GraphqlDocument<ResultOf<...>>
}
export function createGraphqlClient<S>(schema: GraphqlSchema<S>, options?: GraphqlClientOptions): GraphqlClient<S>
export type { Selection, ResultOf }
```

A root that the schema does not have makes its method take `never`.

The example (server script, then front end; it goes into `examples/graphql` and the guide):

```ts no-check
// server: scripts/write-graphql-types.ts, run by `pnpm types` and at boot in development
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { printSchema } from 'graphql'
import { createGraphqlTypes } from 'hinojs/graphql'
import { schema } from '../src/schema.js'

const write = (file: string, text: string) => {
  // Only when it differs: a watcher would start the server again for the same bytes, without end.
  if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text)
}
write('web/graphql-schema.ts', createGraphqlTypes(schema, { scalars: { DateTime: 'string' } }))
write('web/schema.graphql', `${printSchema(schema)}\n`) // for GraphQL Code Generator or gql.tada
```

```ts no-check
// front end
import { createGraphqlClient, GraphqlError, type ResultOf, type Selection } from 'hinojs/client'
import { type Book, schema } from './graphql-schema.js'

const gql = createGraphqlClient(schema, { baseUrl: 'https://api.example.com', headers: () => ({ authorization: token() }) })

// What several queries share is a constant. `as const` keeps `true`; `satisfies` checks the names.
const card = { title: true, author: { name: true } } as const satisfies Selection<Book>
type Card = ResultOf<Book, typeof card> // { title: string; author: { name: string } }

const { book, latest, search } = await gql.query(
  {
    book: { $: { id: '7' }, ...card, year: wide }, // `wide` is a boolean: `year` is asked only when it is true
    'latest:books': { $: { first: 3 }, title: true, reviews: { $: { first: 1 }, stars: true } },
    search: { $: { text: 'tolkien' }, __typename: true, $on: { Book: { title: true }, Author: { name: true } } },
  },
  { name: 'BookPage' },
)
// book:   { title: string; author: { name: string }; year?: number | null } | null
// latest: { title: string; reviews: { stars: number }[] }[]
// search: ({ __typename: 'Book'; title: string } | { __typename: 'Author'; name: string })[]

try {
  await gql.mutation({ addBook: { $: { input: { title: 'Dune' } }, id: true } })
} catch (error) {
  if (error instanceof GraphqlError && error.code === 'FORBIDDEN') showSignIn()
  else throw error
}

// One field may fail and the others count: both, without a throw.
const { data, errors } = await gql.query({ book: { $: { id: '7' }, title: true }, books: { title: true } }, { partial: true })

for await (const { reviewAdded } of gql.subscription({ reviewAdded: { $: { bookId: '7' }, stars: true } }, { signal })) {
  show(reviewAdded.stars)
}
```

The first call sends, with the variables `{ v1: '7', v2: 3, v3: 1, v4: 'tolkien' }`:

```graphql
query BookPage($v1:ID!,$v2:Int,$v3:Int!,$v4:String!){book(id:$v1){title author{name}} latest:books(first:$v2){title reviews(first:$v3){stars}} search(text:$v4){__typename ...on Book{title} ...on Author{name}}}
```

(`year` is in it when `wide` is true.)

## 6. Behaviour of the client

**From the object to the text.** Walk the selection with the name of the current type, starting at
`schema.query` (or the other root). For each own key in the order of the object:

- a value that is `false`, `null` or `undefined`: nothing;
- `$on`: for each case `...on Name{...}`, walked with `Name` as the type;
- else the key is `field` or `alias:field`. `true` writes the name. An object writes the name, its arguments from
  `$`, and, when it has keys besides `$`, the braces with the walk of the field's type, which is
  `schema.types[type][field][0]`.
- An argument whose value is `undefined` is left out. Each other one becomes a variable `v1`, `v2`, ... in the
  order of the walk, with the type from `schema.types[type][field][1]`, and its value goes into `variables` as it
  is (`null` too). So the text is the same for the same shape, whatever the values, and the server's cache of
  validated texts (M44) finds it.

It throws an `Error` that starts with `hino client:` and sends nothing when: a key, an alias, a case or the
operation's name is not a GraphQL name (`/^[_A-Za-z][_0-9A-Za-z]*$/`; a selection built from what a user typed must
not be able to add text to the query); a field with fields or arguments is not in the file ("... is not in the
schema file. Make the file again?"); an argument is not in the file; a selection of fields is empty after what
was left out; a value is neither `true`, an object nor a skip; the root is not in the file. A plain field that the
schema does not have cannot be seen by the client (it is not in the constant) and is the server's `422`.

**A query or a mutation.** `POST` to `baseUrl + path` with `content-type: application/json`,
`accept: application/graphql-response+json, application/json;q=0.9`, the headers of the options and of the call
merged as `createClient` merges them, and the body `{ query, variables, operationName? }`. Then:

| The answer | What the call does |
| --- | --- |
| a JSON object with `data` or `errors`, status 200 to 299, no errors | returns `data` (with `partial`: `{ data, errors: [] }`) |
| the same, with `errors` | throws `GraphqlError` (status, `errors`, `data`); with `partial` returns `{ data, errors }` |
| a JSON object with `errors`, any other status (`400`, `413`, `422`, `429`, ...) | throws `GraphqlError`, with `partial` too: the query did not run |
| anything else that is not 2xx (the problem document of the endpoint's guards, `401`, `403`) | throws `ClientError` with `problem`, as a route does |
| 2xx and not a GraphQL answer | throws `ClientError` with the message "The answer is not a GraphQL answer" |

The message of a `GraphqlError` is that of its first error.

**A subscription.** The same request with `accept: text/event-stream, application/graphql-response+json;q=0.9,
application/json;q=0.8`, so that a refusal comes as JSON with its status (the middle row of the table in
`docs/graphql.md`, "What the client sends and gets"). Nothing is sent before the first `next()` of the iterator.

- An answer that is not a stream is handled by the table above; a `200` JSON answer yields once, or throws, and ends.
- `event: next`: the data is parsed. With `errors` it throws `GraphqlError` and the stream is closed; with
  `partial` it yields `{ data, errors }` and goes on. Else it yields `data`.
- `event: complete`: the iteration ends. Any other event name, and comments, are passed over.
- **The stream ends without `complete`** (the server cut it: `maxAge`, `disconnect()`, a shutdown; or the network
  did): the request is sent again after a wait, with the headers asked for again, so a new token is used and the
  guards see the caller as they are now. So does a `503` (with its `retry-after` as the least wait) and a `fetch`
  that rejects without the signal having been aborted. The wait is 1 s, doubled each time up to 30 s, with up to
  20% taken off at random, and is 1 s again once an event has come. Every other refusal throws. With
  `retry: false` nothing is sent again: a cut ends the loop, a `503` and a rejection throw.
- Events between two streams are missed: the server has no replay (part 5). The guide says to read the state again
  after a gap where that matters; the client does not tell (kept small; an `onReconnect` can follow when asked for).
- Leaving the loop (`break`, an error) cancels the reader, as today. An aborted `signal` ends a wait at once and
  throws its reason, as `fetch` does.

**`readEvents` and `complete`.** The noted gap is closed without a change for `@Sse()`. The loop of `readEvents`
becomes `readMessages(response)`, which yields `{ event, id, data }` with `data` as text, for every event that has
data. `readEvents` is written over it and does what it does today (JSON or text, `error` throws, `onEventId`); the
GraphQL client reads `readMessages` itself and looks at the name. An `@Sse()` event with empty data stays the
empty string, which is what a browser's `EventSource` gives.

**`document()`** returns what would be sent, and sends nothing. For a client with a cache of its own,
`parse(doc.query)` of `graphql` is a document, and `doc.variables` goes with it.

## 7. Where the code goes

- `src/graphql/codes.ts`: the union `GraphqlCode` alone, no import. `errors.ts` and `index.ts` export it from
  there, so the client's types never reach a file that imports `graphql`.
- `src/graphql/types.ts`: `createGraphqlTypes`. Exported from `src/graphql/index.ts`.
- `src/client/shared.ts`: `ClientError`, `problemOf`, `FetchLike`, the merge of headers, `readMessages`,
  `readEvents`, moved out of `index.ts` unchanged. Needed because `GraphqlError extends ClientError` at load time,
  and `index.ts` exports the GraphQL client: two files that import each other would fail there.
- `src/client/graphql.ts`: the types of section 4, the walk, the client. No import outside `src/client` but the type
  `GraphqlCode`. `index.ts` exports from it. No new entry in `package.json`: unused code is dropped by a bundler
  (`sideEffects` names the polyfill alone).

## 8. Build steps, in order

1. `codes.ts`, and the move into `shared.ts` with `readMessages`. `test/client` passes unchanged.
2. The types of section 4 with `test/types/graphql-client.types.ts`, against a file written by hand in the form of
   section 3. Nothing runs yet.
3. `createGraphqlTypes` with its tests. Replace the hand-written file of step 2 by one that a test makes from an
   SDL and compares, so that the types and the generator cannot drift apart.
4. The walk and `query`/`mutation`/`document`, tested against a real endpoint through
   `fetch: (url, init) => app.request(url, init)`.
5. `subscription`, against the endpoint of part 5.
6. The time of the type checker: a script in `bench/` that writes the made schema of section 0 and runs `tsc` on
   it with `--extendedDiagnostics`. Write the numbers into `PLAN.md`. If TypeScript 5.9 is at hand in
   `test/toolchains`, there too. Look at completion in an editor once (names of fields, of arguments, of cases),
   and say in `PLAN.md` what was seen.
7. `examples/graphql`: the script, the two files checked in, the test that they are current, a client test. If
   `biome check` reformats the made file, name it in `biome.json` as not checked, and say so in the guide.
8. The guide: `docs/graphql.md` gets "Types for the front end" (the file, one repository and two, what the file
   shows, the spellings in a table, scalars, errors, subscriptions, what a query as an object costs, a short
   section each for GraphQL Code Generator and gql.tada with `schema.graphql`, and the sentence on TypeScript 7 for
   gql.tada with its date). `docs/client.md` gets a short section that points there. `docs/comparison.md`, the
   changelog, `pnpm check:guides`, `scripts/llms.mjs`. `PLAN.md`: what was settled, and what the build changed as
   the last section of this design. The version is the coordinator's: a MINOR bump, with parts 4 and 5 or after them.

## 9. Settled, each with its reason

| Question | Settled | Why |
| --- | --- | --- |
| `.d.ts` or `.ts` | `.ts` with one constant | variables need the type of each argument at run time; one file is one import |
| Where the argument types live in the types | in the type itself, as optional `$` and `$on` | no type needs the schema as a parameter: 40 lines, fast, and `Book` is still usable as the shape of a whole book |
| Who writes the file | the application, in a script | Hino has no CLI; `hinojs/graphql` has nothing that is only on Node; `createClientManifest` is the model |
| A helper that writes only what changed | no | three lines, shown in the guide with the reason |
| A path that serves the file | no; a controller in the guide | the core cannot know production, and the file opens the schema as introspection does |
| Two repositories | the guide: the server's CI commits or publishes the file (first), or `curl` from that controller | nothing to install or run on the front end |
| `client.graphql` | `createGraphqlClient` | `createClient` is typed by controllers and every name in it is a group |
| Arguments | `$` | the plan's; no GraphQL name has `$`, so it never meets a field. genql's `__args` is a legal field name |
| Alias | `'name:field'` | GraphQL's own order, the answer has `name`; tried, with the key checked |
| Union, interface | `$on: { Book: {...} }`, `__typename: true` tells the cases apart | one key, and the answer is a union that TypeScript narrows |
| Shared fragment | a constant with `as const satisfies Selection<T>`, spread | plain TypeScript; no helper, no GraphQL fragment in the text |
| `@include`, `@skip` | a value of `false`, `null` or `undefined` leaves the field out, and a `boolean` makes it optional in the answer | the condition is known on the client; the text stays without directives |
| Other directives, GraphQL fragments, named variables | not there | nothing needs them when the client writes the text |
| All plain fields at once (genql's `__scalar`) | not there | it asks for what the page does not use, and the constant would need every field |
| Scalars | `scalars` gives the type as text; default `unknown` | Hino cannot know what a scalar writes; `unknown` makes the application say it |
| Who parses a `DateTime` | nobody | as `Jsonify` for routes; a parser would need every scalar's place in the constant and a walk over each answer |
| `data` and `errors` | throw `GraphqlError` with both; `partial: true` returns both | the common case reads `data` alone, as the plan's example; a thrown error has no type, so the typed way is a return |
| A refused field in the type | nothing new: `null` | the guide tells to make a field that can fail nullable, and the schema's nullability is in the file |
| The codes | `error.code`, `extensions.code: GraphqlCode \| (string & {})` | the editor offers Hino's, and an application's own code is still allowed |
| A refusal (`422`) with `partial` | throws | `partial` is for an answer; a query that did not run has none |
| Subscriptions | async iterable; comes again after a cut | as `@Sse()` in the client; part 5 cuts without `complete` so that the client returns and the guards run |
| An error in one event | throws, with `partial` it is yielded | the same rule as for a query |
| `readEvents` and `complete` | unchanged; the GraphQL client reads the names | the empty string is the standard's answer for `data:` |
| `TypedDocumentNode` | not from Hino; `document()` gives text and variables | it would bring `graphql`'s types into the client; said in the guide only after part 8 tried one client |
| A separate entry `hinojs/client/graphql` | no | one import for the front end; bundlers drop what is not used |
| Names that TypeScript refuses, or `Schema` | the generator stops and names the type | an option to rename can follow when a schema has it |
| The order of the file | the schema's | the same schema gives the same bytes without sorting, and the file reads like the schema |

## 10. Tests that must exist

`test/graphql/types.test.ts` (the generator):
- the schema of section 3 gives exactly the text of section 3 (a snapshot in the test file), twice the same;
- every wrapping: `T`, `T!`, `[T]`, `[T!]`, `[T]!`, `[T!]!`, `[[T!]!]`, for an output and for an argument;
- an argument and an input field with a default are optional; a `@oneOf` input;
- an interface and a union have `getPossibleTypes()` in `__typename` and `$on`; an interface that implements another;
- `scalars`: named, not named (`unknown`), a name the schema lacks (error);
- a description with `*/`, a deprecation; types with `__` are not there; a schema without `Mutation`;
- a type named `Schema` and one named `string` stop it; the text of an argument's type (`[ID!]!`) is in the constant;
- the output compiles: it is the file that the types test imports (step 3).

`test/types/graphql-client.types.ts` (checked by `pnpm typecheck`, never run), each answer compared exactly:
- arguments, nested objects, lists, nullable fields; an alias of an object and of a plain field with arguments;
- a union with `__typename` (narrowed by it), an interface with one case, a case that is not asked;
- a `boolean` value and a conditional spread give optional keys; a spread constant; a variable as an argument;
- an input object with a list; `partial: true` gives `{ data: ... | null; errors: GraphqlFault[] }`;
- `subscription` gives an `AsyncIterable`; `mutation` of a schema without one takes nothing;
- `@ts-expect-error` for: a field that is not there, at the root, two levels down, under an alias and in a case; a
  missing argument; one of another type; one that the field does not have; a wrong enum value; a field of an input
  that is not there, and one that is missing; `true` for an object; fields under a plain field; a case that is
  not there; a required argument of a plain field left out.

`test/client/graphql.test.ts` (against an app with `graphql()` of part 4 and 5, through `app.request`):
- the text and the variables of the example in section 5, letter for letter; the same shape with other values
  gives the same text; an `undefined` argument and a skipped field are not in it; `null` is sent;
- each refusal of the walk throws before anything is sent, with a key such as `'a b'`, `'x}y'` and `'__proto__'`;
- a query answers; a field that fails throws `GraphqlError` with `code`, `errors`, `data`, and with `partial`
  returns both; a `422` throws with `partial` too; a `401` of the endpoint's guard is a `ClientError` with
  `problem` and no `GraphqlError`; an answer that is not GraphQL;
- the headers: of the options (a function, asked for at each call), of the call, `accept`;
- `readMessages` gives the name of each event, and `readEvents` over it passes `test/client` unchanged, with
  one test more: `event: complete\ndata:\n\n` is the empty string there;
- a subscription yields each event and ends at `complete`, with nothing yielded for it; a method that throws on
  the server throws here; with `partial` an event with `errors` is yielded and the next one comes; a refusal
  (`subscriptions` off, `429`) throws from the first `next()`;
- a stream that is cut (`Subscriptions.disconnect`) is opened again and yields the next event, with fake timers;
  the wait doubles and starts again after an event; `retry: false` ends; a `503` waits `retry-after`; `break`
  closes the connection (the server's count of open streams is 0); an abort during the wait throws its reason.

`examples/graphql`: the checked-in file equals `createGraphqlTypes(schema, ...)` (line ends made `\n` first, for a
checkout on Windows), and a query through the client is answered.

## 11. Not done, and said in the guide

- A query cannot be pasted from GraphiQL; the two tools for text are named, with `schema.graphql`.
- No `graphql-ws`, no replay: events during a gap are missed.
- The limits of the endpoint hold for the client's text too (`maxDepth` 8, `maxRootFields` 10, each alias counted).
- A front end that must not show the whole schema cannot use the file as it is: there is no option that leaves
  types out.
- Not verified here: completion in an editor, TypeScript before 7, `String(type)` of graphql-js, Apollo and urql
  with `document()`, and what genql and Zeus do for subscriptions.

## 12. What the build changed

- **The file has each interface on lines of its own**, also a short one, and no comment on a scalar but its description. The
  arguments of a type and its line in the constant stay one line each, which `biome check` would break: the made files
  are named in `biome.json` as not checked.
- **More names stop the generator**: the reserved words of TypeScript (`class`, `enum`, `await`), which cannot name an interface.
  So does a schema without a type for queries. `scalars` with the name of a type that is no scalar of the application is an error.
- **The types of section 4**, compiled first, needed four corrections. A list that may be `null` in an input let a
  misspelled field through (`ExactInput` split the union). A scalar that is `unknown` refused every object as an argument. A
  scalar typed as `any` counted as an object. A value that may be `null` did not make its field optional in the answer.
- **`readMessages` also yields an id without data** (`data: undefined`): `readEvents` reports it to `onEventId`, as before.
- **`document()` has the kind as a type parameter**, and a root that the schema lacks takes `never` there too.
- **A name with two underscores, but `__typename`, is refused by the client.** `__proto__` is a name in GraphQL's form, so
  the check of the form alone would have sent it.
- **An answer of `application/problem+json` is never a GraphQL answer**, since a problem may have `errors` of its own.
- **A selection that is refused throws from `subscription()` itself**, not from the first event.
- **The check of the made file** is `test/client/graphql-schema.ts`, from `test/client/graphql-fixture.ts`: the schema of
  section 3 with a few fields more. It is the snapshot, the import of the types test and that of the client test.
- **The example of section 5** is `examples/graphql/web/books.ts`, with the script `write-types.ts` beside the app.
- Verified since section 11 was written: `String(type)`, TypeScript 5.9.3 and 6.0.3, and completion through the language service
  of 5.9.3 (`PLAN.md`). Added on request of the first application: what a function that asks returns is written in full into a
  declaration, which a test compiles.
- **Fields with one name in the answer** (found by the store of M49): `$on: { Product: { description: true }, Category: {
  description: true } }` compiled, and the server refused it where one is `String!` and the other `String`. The types now
  follow "Field Selection Merging" of the specification, for two cases, a case and what is beside `$on`, and two keys such
  as `title` and `'title:note'`, inside objects too. Two cases may have other fields and arguments under one name when
  the shapes are the same. Where one object has both, a `$` on either is refused, since each argument is a
  variable of its own and the server compares their names.
- **`$leaf` in the file**, for that: the GraphQL type of each scalar and enum but `String`, `Int` and `Boolean`. `ID` and
  `String` are both `string` in TypeScript, and an `unknown` hides its `null`. It is only a type and not in the bundle.
- **What the types do not see**: a selection of the type `Selection<Book>` itself, without `as const satisfies`. What it asks
  for is not known, so the server decides, and its answer has the fields of the schema as optional ones.
- **A selection without a field, and a subscription with two fields or `__typename`, do not compile.** An alias that is not a
  name still does, and the client throws: a type that looks at each letter costs more than it finds.
- **A first request of a subscription that gets no answer is thrown**, and not tried again (section 6 had it otherwise): a
  wrong URL or header fails for ever. After one answer, of any status, a rejection is tried again.
- **A good answer is read once**, without `clone()`. The response in an error can still be read; where the status was 2xx it
  is a new one with the same text, status and headers, and without `url`.
- **`fetch` is an option of a call too**: SvelteKit gives each `load` its own.
