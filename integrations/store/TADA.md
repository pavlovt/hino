# M49: the same operations with gql.tada

This is the trial as it was. [The whole store on gql.tada](#the-whole-store-on-gqltada), at the end, came after it.

Tried on 2026-12-27 on Windows with `gql.tada` 1.11.7, `@0no-co/graphqlsp` 1.20.0, `@gql.tada/content-mapper` 0.2.0,
TypeScript 7.1.2 and Node 26. The trial is in `trials/gql-tada/`. It is the counterpart of `TYPES.md`.

Unless a line says "read, not tried", it was run on this machine.

The trial used the operations and the schema as they were at 21:42 on that day, copied into its folder. The store has changed
`Catalogue`, `ProductDetails`, `CheckoutDetails`, `OrderState` and the schema since. The trial was not run on the new ones.

## In short

- All 9 operations are said exactly, since they are the store's own text. All 9 answer types are right. One of them
  (`Catalogue`) has another form than Hino's.
- `tsc` 7.1.2 alone infers the types. It does **not** find a mistake in the text of a query that is written in a `.ts` file.
  `gql-tada check` finds all of them, with clear messages, and it runs on Windows with TypeScript 7.
- There is a newer, experimental way: queries in `.graphql` files, read by `tsc` itself. Then `tsc` and TypeScript's own
  language server report the GraphQL mistakes, on Windows too.
- GraphQLSP's language server does not work on Windows. It says so itself.
- gql.tada sends nothing. A prototype of `gql.send(document, variables, options)` over Hino's client took 36 lines and a
  printer of 61, and ran against the store.

## The parts

| In `trials/gql-tada/` | What it is |
| --- | --- |
| `scripts/write-schema.ts` | writes `schema.graphql` with `printSchema` from `store-api/src/type-defs.ts` |
| `src/graphql-env.d.ts` | the schema as types, written by `gql-tada generate-output` |
| `src/open/`, `src/masked/` | the nine operations, without and with fragment masking |
| `test/open.types.ts`, `test/masked.types.ts` | the type tests, with the strict comparison of `operations.types.ts` |
| `mistakes/` | 17 small files, each with a mistake |
| `mapper/`, `all31/` | the store's `.graphql` files, unchanged, read by `tsc` |
| `src/send.ts`, `src/stream.ts` | the smallest sender, and a reader for a subscription |
| `src/typed-document.ts`, `src/text-of.ts` | the prototype for Hino's client |
| `cost/` | the folders for the numbers |

`typescript@7.1.2` is a small package that starts a native `tsc.exe`. It has no `tsserver.js`. Its editor server is
`tsc --lsp --stdio`. `import 'typescript'` gives only the version.

## The nine operations

| Operation | Said | Answer type |
| --- | --- | --- |
| Suggestions | exactly | the same |
| CartDetails | exactly | the same |
| Home | exactly | the same |
| Catalogue | exactly, with `@include`, `@skip` and defaults | right, but another form: see below |
| ProductDetails | exactly | the same (expected type written here, `operations.types.ts` has none) |
| SaveProduct | exactly | the same |
| Checkout | exactly | the same, `data` only |
| AdminOrders | exactly, `status: PAID` for a list too | the same (expected type written here) |
| StockChanged | exactly | the same |

"The same" is without fragment masking (`disableMasking: true`). The only change to the text: each fragment is a
`graphql()` of its own and is given to the query in a list, `graphql(text, [ProductCard])`.

**Catalogue.** `...CategoryIntro @skip(if: $nextPage)` is all or nothing. gql.tada makes a union of the two cases. Hino makes each
field optional. The union is more exact, but `category.name` needs a check first: `'name' in category`.

**The variables** are right, with one exception. `inStock: Boolean! = false` in an input type accepts `null` in the types, and the
server refuses it. Hino's client finds this one.

**Fragment masking** is on by default. Then `home.newest.items[0]` has no `name`, and a component opens it:

```ts
const product = readFragment(ProductCard, item)
```

It gives each component its own fields and nothing else. It costs a call in each component and an import of the
document. One option turns it off for the project.

### All 31 operations

The 31 files of `store-api/operations/` were also compiled unchanged through the content mapper (below). All 31 are accepted.
The answers were not compared for the other 22, except one, and that one is flawed:

**CheckoutDetails** asks for `lines` in a fragment and again beside it. With masking off, gql.tada joins the two lists with `&`. `lines[0].problem`
is right, but `lines.map((line) => line.id)` is an error, since `map` sees only the first list. Hino's client needs hand
work for the same operation.

## Mistakes, and who finds them

| Mistake | `tsc` alone, query in `.ts` | `gql-tada check` |
| --- | --- | --- |
| a field that the schema lacks | **nothing** | found |
| the same field, when its value is used as a number | found, poor message | found |
| a required variable is missing | found | not its task |
| a wrong enum value, in a variable | found | not its task |
| a wrong enum value, in the text | **nothing** | found |
| a variable's value of the wrong type | found | not its task |
| a variable declared with the wrong type | **nothing** | found |
| a fragment on a type that cannot be there, inline or named | **nothing** | found |
| a fragment that was not given in the list | **nothing** | found |
| a missing or unknown argument | **nothing** | found |
| one name for `String!` and `String` | **nothing** | found |
| a syntax error | **nothing** | found |
| an unknown type of a variable | only at the call | found |
| no fields of an object, or fields of a plain value | **nothing** | found |
| a variable too many | found | not its task |
| the page reads a field that was not asked for | found | not its task |

What `tsc` says:

```
02-unknown-field-read.ts(13,14): error TS2322: Type 'unknown' is not assignable to type 'number'.
03-missing-variable.ts(12,54): error TS2741: Property 'slug' is missing in type '{}' but required in type '{ slug: string; }'.
05-enum-in-variable.ts(11,55): error TS2322: Type '"CHEAPEST"' is not assignable to type '"NEWEST" | "PRICE_DOWN" | "PRICE_UP" | "RATING"'.
06-variable-value.ts(11,56): error TS2322: Type 'number' is not assignable to type 'string'.
17-field-not-asked.ts(12,30): error TS2339: Property 'slug' does not exist on type '{ name: string; }'.
```

A field that does not exist has the type `unknown`, and nothing complains until it is used.

What `gql-tada check` says, with the line and column of the word:

```
Cannot query field "prize" on type "Product".
Value "CHEAPEST" does not exist in "ProductSort" enum. Did you mean the enum value "NEWEST"?
Variable "$slug" of type "Int!" used in position expecting type "String!".
Fragment cannot be spread here as objects of type "Category" can never be of type "Order".
Field "product" argument "slug" of type "String!" is required, but it was not provided.
Fields "description" conflict because they return conflicting types "String!" and "String". Use different aliases ...
```

These are far better than the messages of Hino's client in `TYPES.md`.

### With the queries in `.graphql` files

`@gql.tada/content-mapper` lets `tsc` read `.graphql` files. gql.tada calls it **experimental**. The store's files work unchanged.
`tsc --runExternalCode` alone then says:

```
Wrong.graphql(1,13): error gql.tada11: Variable "$slug" of type "Int!" used in position expecting type "String!".
Wrong.graphql(4,5): error gql.tada11: Cannot query field "prize" on type "Product".
Wrong.graphql(6,18): error gql.tada11: Value "CHEAPEST" does not exist in "ProductSort" enum. Did you mean ...
Wrong.graphql(10,5): error gql.tada11: Fragment cannot be spread here as objects of type "Category" can never ...
```

- Neither `graphql-env.d.ts` nor `gql-tada check` is needed for these files.
- While a `.graphql` file has such a mistake, `tsc` hides the other type errors of the project. Seen here, and documented.
- Without the flag `tsc` stops: `TS18068: Content mappers require the '--runExternalCode' command line flag`.
- The bundler has to load the files. The package has a `transform` for that. It gave a module when called by hand. In Vite: **not tried**.
- Together with the store's `braceml check` and its Svelte mapper: **not tried**.

## The three claims of the earlier design

| Claim | | The run that shows it |
| --- | --- | --- |
| On TypeScript 7 the plugin is not loaded | **true** | The plugin is in `tsconfig.json`. `tsc` and `tsc --lsp` report nothing for `prize`. `doctor` says the same |
| The editor needs another language server, which does not run on Windows yet | **partly** | True for `graphql()` in `.ts`: the proxy starts, its GraphQL part stops with an error, and only TypeScript's own help is left. Not true for `.graphql` files with the mapper: TypeScript's own server reported all 4 mistakes on Windows |
| `tsc` reports no GraphQL mistakes, so `gql-tada check` runs beside it | **partly** | True for the text in `.ts` files. But `tsc` checks variables and what the page reads. With the mapper `tsc` reports the mistakes in `.graphql` files |

## The tools on Windows with TypeScript 7.1.2

| Command | |
| --- | --- |
| `gql-tada generate-output` | works |
| `gql-tada check` | works. Exit code 1 for a mistake, 0 for warnings |
| `gql-tada doctor` | works, and warns about TypeScript 7 |
| `gql-tada generate-schema` | works, from a file |
| `gql-tada turbo` | works |
| `gql-tada generate-persisted` | works |
| `gql-tada scan` | works (experimental) |
| `graphqlsp --stdio` (the editor) | **fails** in its GraphQL part |

No command failed on 7.1.2, so TypeScript 5.9 and 6.0 were not tried.

## The editor

Tried with a small LSP client (`scripts/lsp.mjs`) in place of an editor. No real editor was opened.

- TypeScript's own server, a query in `.ts` with a wrong field: 0 mistakes, no hover, no GraphQL completion.
- `graphqlsp --stdio`, the same file: the same nothing, and on stderr
  `TypeScript 7.1's sync API client can't connect to API pipes on Windows yet.`
- TypeScript's own server with `runExternalCode`, a wrong `.graphql` file: 4 mistakes with the messages above. No hover and no
  completion at the one place that was tried.

Read, not tried:

- The [README of GraphQLSP](https://github.com/0no-co/GraphQLSP#typescript-7-editor-integration) (on 2026-12-27): "Windows isn't supported yet", because of the
  API of TypeScript 7.1. The VS Code extension goes through the same connection.
- [GraphQLSP 421](https://github.com/0no-co/GraphQLSP/issues/421), "Support for Typescript 7", closed 2026-12-21: 7.1 is supported from 1.20.0, 7.0 is not.
- [GraphQLSP 447](https://github.com/0no-co/GraphQLSP/issues/447), closed 2026-12-21: the VS Code extension for TypeScript 7 is published.
- No open issue about Windows was found in either repository, so there is no date for it.
- [gql.tada's installation page](https://gql-tada.0no.co/get-started/installation#typescript-7) says the same three things as the claims.

All of this is six days old. It can change soon.

## Sending

A document says nothing about how it is sent. The smallest sender (`src/send.ts`) has **51 lines**: the text by `print`, the
variables, a `fetch` for each call, a `GraphqlError`, and `sendPartial` with `data` beside `errors`. The subscription needs **65
more** (`src/stream.ts`): reading the events, and opening the stream again when it was cut.

Run against the store's app in the process: `Home`, `Suggestions`, `ProductDetails` and `Catalogue` (twice) gave the same answers as the
text. A guest at `AdminOrders` gave `UNAUTHENTICATED`. `Checkout` gave `data` beside `errors`. `StockChanged` gave its first event. The new
tries after a cut stream were **not tried**.

## The time of the type checker

`tsc --extendedDiagnostics`, the nine operations, one field read of each answer, the middle of five runs. Two other agents were
working on this machine, so look at the types and instantiations more than at the times.

| | Types | Instantiations | Memory | Check | Total |
| --- | --- | --- | --- | --- | --- |
| Hino's client | 10,789 | 90,195 | 47 MB | 0.03 s | 0.08 s |
| gql.tada | 65,239 | 577,280 | 66 MB | 0.09 s | 0.13 s |
| gql.tada, with masking | 65,022 | 574,400 | 66 MB | 0.10 s | 0.14 s |
| gql.tada, with `turbo` | 1,278 | 1,208 | 42 MB | 0.003 s | 0.04 s |
| the file of the schema alone: Hino | 985 | 172 | 42 MB | 0.001 s | 0.04 s |
| the file of the schema alone: gql.tada | 340 | 0 | 41 MB | not shown | 0.04 s |
| all 31 as `.graphql` files (one run) | 62,681 | 607,304 | 65 MB | 0.18 s | 0.44 s |

- gql.tada does about six times the work, and it does not matter at this size: 0.06 s.
- `turbo` takes nearly all of it away. It is one more file to make again (13 kB for the nine), and an old one is no mistake: a query that is not in it is
  inferred as before.
- `gql-tada check` took 0.6 s for the trial.

## In a `.svelte` file and in BraceML

- The types need no scan: a query can be in any file that `tsc` reads. `check` and `turbo` read the files of `tsconfig.json`. A file that is only
  imported, and not in `include`, was **not** in the cache of `turbo`.
- `gql-tada check` reads a `.svelte` file with `--runExternalCode` and `@sveltejs/ts-content-mapper`: `Page.svelte 3:53 Cannot query field "prize"`. Without
  the flag it says "No problems found", and only `doctor` warns.
- A page in BraceML's syntax was **not tried**. The store's queries are in `.ts` modules, so it does not need it.

## What Hino has to give a project that uses gql.tada

### 1. The setup that worked

```sh
pnpm add gql.tada
pnpm add -D typescript@7.1.2 graphql
```

A script of the server writes the schema: `writeFileSync('web/schema.graphql', printSchema(schema))`, as the guide already shows.

```jsonc
// tsconfig.json. TypeScript 7 does not load the plugin, but gql.tada's commands read their settings here.
"plugins": [{ "name": "gql.tada/ts-plugin", "schema": "./schema.graphql", "tadaOutputLocation": "./src/graphql-env.d.ts" }]
```

```ts
// src/graphql.ts
import { initGraphQLTada } from 'gql.tada'
import type { introspection } from './graphql-env.d.ts'

export const graphql = initGraphQLTada<{
  introspection: introspection
  disableMasking: true // leave it out for fragment masking
  scalars: { Money: number; DateTime: string }
}>()
```

In CI, and after each change of the schema: `gql-tada generate-output`, then `tsc --noEmit`, then `gql-tada check`.

`npx gql-tada` and `npx tsc` failed in this folder (`Cannot find module`), and `pnpm exec` worked. The cause was not looked for; `npx tsc`
failed the same way, so it is not gql.tada.

**Who writes `graphql-env.d.ts`?** Three ways were tried. The types were the same in all three.

| | Needs | Types / instantiations of its test |
| --- | --- | --- |
| `gql-tada generate-output` | nothing more | (the same file as the next) |
| `outputIntrospectionFile` of `@gql.tada/internal` | a package that is named internal | 68,168 / 639,197 |
| `` `export type introspection = ${JSON.stringify(introspectionFromSchema(schema))}` `` | only `graphql` | 41,495 / 407,790 |

Leave it to `generate-output`. The project has the command anyway, for `check`, and Hino then has only `schema.graphql` to keep right. The third way is
one line for a guide, for who wants no command, and it depends only on GraphQL's own introspection.

### 2. What a document is at run time

`graphql(text)` returns a parsed document: `kind`, `definitions` and `loc`. The fragments are added to `definitions`. The source text is not in it
(`loc.source` is undefined). So a sender has to print it. In a browser bundle, minified:

| | Size | gzip |
| --- | --- | --- |
| `print` of `graphql` | 11.7 kB | 3.6 kB |
| `print` of `@0no-co/graphql.web` (gql.tada depends on it) | 2.7 kB | 0.9 kB |
| a printer of our own, 61 lines (`src/text-of.ts`) | 1.7 kB | 0.6 kB |
| for comparison: gql.tada itself | 7.7 kB | 2.7 kB |
| for comparison: `hinojs/client` | 6.0 kB | 2.8 kB |

Our printer was compared with `graphql` on the 31 operations, the 14 documents of the trial and one odd query. All 46 mean the same.

### 3. `gql.send`

The answer and the variables can be read without gql.tada. Its `DocumentDecoration` has the usual field, and so have `TypedDocumentNode` and
the strings of GraphQL Code Generator:

```ts
type TypedDocument<R, V> = (string | String | { readonly kind: string; readonly definitions: readonly unknown[] }) & {
  __apiType?: (variables: V) => R // only a type
}

send(document: TypedDocument<R, V>, variables: V, options?: GraphqlCallOptions): Promise<R>
send(document: TypedDocument<R, V>, variables: V, options: GraphqlCallOptions & { partial: true }): Promise<{ data: R | null; errors: GraphqlFault[] }>
listen(document: TypedDocument<R, V>, variables: V, options?: GraphqlStreamOptions): AsyncIterable<R>
```

`variables` can be left out when none is needed. Two methods, because the type of a document does not say whether it is a subscription.

The prototype is `src/typed-document.ts`, 36 lines over `createGraphqlClient` of 0.56.0. It puts the text in the place of a small query, in the `fetch` of
the call. So the errors, `partial`, `headers` and the stream are Hino's own code. `scripts/run-client.ts` ran it on the store:

- `Home` and `ProductDetails` answered.
- `AdminOrders` as a guest threw a `GraphqlError` with `UNAUTHENTICATED`. A query that is not valid threw one too, status 422.
- `Checkout` with a refused payment gave the order **and** the error `The payment was refused`, with its path.
- `StockChanged` gave a first event, and a second one after an order (24 left, then 23).

`test/client.types.ts` checks the types: masked and unmasked documents, `TypedDocumentNode`, the string class, a missing, a wrong and an extra variable.

For the real method Hino's client needs little: `run` and `listen` in `src/client/graphql.ts` already work on a `{ query, variables }`. They have to take one that is given,
and not only one that `documentOf` made. Then: the printer, the type `TypedDocument` to export, and a clear error when `send` is given a subscription.

## What to install, configure and run

| | gql.tada | Hino's client |
| --- | --- | --- |
| Packages | `gql.tada`, and `graphql` for `print` | none besides `hinojs` |
| Files made from the schema | `schema.graphql`, `graphql-env.d.ts`, with `turbo` a cache | `graphql-schema.ts` |
| Written by hand | `src/graphql.ts`, a sender (0 lines with a `gql.send`) | the client, 1 line |
| `tsconfig.json` | the plugin entry | nothing |
| In CI | `tsc`, **and** `gql-tada check` | `tsc` |

## What was awkward

1. A wrong field is no error in `tsc` (`mistakes/01-unknown-field.ts`). Who forgets `gql-tada check` in CI has no check of the text.
2. The union of `Catalogue` (`test/open.types.ts`), and the two lists of `CheckoutDetails` (`all31/src/reads.ts`).
3. `check` warns about fields that nobody reads in the same file, 15 times for the trial. They are warnings and do not fail.
4. A fragment is written in the text and again in the list.

What was easy: the setup, pasting the text, conditions, defaults, aliases. The text of 9 operations was right at the first try.

## The two side by side

| | gql.tada | Hino's client |
| --- | --- | --- |
| Can say every operation | 9 of 9 exactly, and 31 of 31 compile. 1 has a flawed type | 28 of 31 exactly, 3 another way |
| Mistakes found by `tsc` alone | variables and what the page reads. Not the text, except in `.graphql` files (experimental) | the query, the arguments and what the page reads |
| Messages | clear, they name the field and the type | the place is right, the text often poor |
| Pasted from GraphiQL | yes, with fragments apart | no |
| Editor, TypeScript 7, Windows | types: yes. Text in `.ts`: nothing. Mistakes in `.graphql` files: yes. No real editor tried | not tried (`TYPES.md` says so too) |
| Extra tools in CI | `gql-tada check` | none |
| Sending and subscriptions | none. 51 + 65 lines, or a `gql.send` | built in |
| Type-check cost, nine operations | 577,280 instantiations, 1,208 with `turbo` | 90,195 |
| Who maintains it | the 0no.co team. The last 8 commits: 6 by one person, 2 by a bot. 1.11.7 is from 2026-12-21 | Hino |
| What Hino must write and keep | `schema.graphql`. For `gql.send`: the printer and one type | the types of the client, `createGraphqlTypes`, the messages |

## What the evidence favours

For a store of this size on Windows with TypeScript 7, both work, and neither costs time. If one command (`tsc`) must find every mistake
today, without an experimental part, the evidence favours Hino's client. If clear messages, GraphQL's own text and pasting count more than one more
command in CI, it favours gql.tada.

Two things would change this. If the mapper for `.graphql` files leaves its experimental state, gql.tada has the better messages in `tsc` itself, and in the
editor on Windows. If the messages of Hino's client get better, its weak side is gone.

Not known: how either feels in a real editor, whether the mapper runs in Vite and beside `braceml check`, how both behave with hundreds of
operations, and when GraphQLSP will run on Windows.

## The whole store on gql.tada

Done on 2026-12-27, after the trial, with `hinojs` 0.57.0 from npm and `gql.send` / `gql.listen`, on Windows with the same versions. The second
set of operations is `src/lib/operations-tada/`. "Two sets of the operations" in `TYPES.md` says how to switch.

- **30 of the 31 texts went in unchanged** from `store-api/operations/`, with the fragments apart. The other is `CheckoutDetails`.
- **All 31 give the same answer** as the objects (`store-api/test/tada-operations.test.ts`), and the 6 browser tests pass with each set.
- **No page was changed for the types.** Only `shop/types.ts` imports through `#lib/operations/` now, and no longer by a relative path.
- `graphql-env.d.ts` (29 kB) is checked in, as `graphql-schema.ts` is: the type checks of `store` and `store-api` then need no step before
  them. CI makes it again and fails when it differs.

### Differences in the types

29 of the 31 answer types are equal (`test/operations-tada.types.ts`). The rest, and what the arguments accept:

| Where | Objects | gql.tada | Done |
| --- | --- | --- | --- |
| `addToCart`, a line of which nothing is asked | `{}` | `{ __typename?: 'VoucherLine' }`, though the answer has none | nothing, no page reads it |
| `adminProduct` | `__typename` in `admin` | not there | nothing, no page reads it |
| `checkoutDetails` | `lines` joined by hand | `A[] & B[]` with the reference's text, and `map` knows only `A`: `problem` was an error in the page | `lines` is asked for in one place |
| null for a value with a default (`filter.inStock`, `quantity`, `first`) | an error | accepted, and the server refuses it | a test says so |
| `adminOrders` with `status: null` | accepted, and works | an error, by `$status: [OrderStatus!]!` | nothing |

The trial's union in `Catalogue` is gone, since the text no longer has a condition on a fragment.

### Mistakes that were made on purpose

Each in `operations-tada/`, then `braceml check` with `STORE_OPERATIONS=tada` and `gql-tada check`:

| Mistake | `braceml check` | `gql-tada check` |
| --- | --- | --- |
| a variable that the operation does not declare, `query Suggestions` without `($text: String!)` | **nothing** | found |
| a field that the schema lacks | only the comparisons in `test/` | found, with its name |
| a syntax error | 6 errors, none says what it is | found |
| a fragment that is not in the list | 5 errors in the page | found |
| a variable of the wrong type (`Int!` for `ID!`) | an error in the page that passes it | found |
| `lines` in two places | an error in the page | nothing, it is valid |
| a field that a page reads and the text does not ask for | found | nothing, not its task |
| a flag that is forgotten, a variable's wrong name | found | nothing, not its task |
| `send` of a subscription, `listen` of a query | errors where the answer is used, none at the call | nothing |
| null for a value with a default | **nothing** | nothing |
| the options given as the variables, below | **nothing** | not tried |

### Hino 0.57.0 and its guide

1. **`gql.send(SignOut, call)` compiles, and is wrong.** For a document without variables the options are taken for the variables. The `fetch` in
   them is not used, so in a `load` the call failed with `Failed to parse URL from /api/graphql`. Right is `gql.send(SignOut, {}, call)` (or
   `undefined`). The guide says that the variables can be left out, and not what to write when there are options.
2. The guide has no word on a function that passes variables on. It is `VariablesOf<typeof AddToCart>` of gql.tada. For objects the guide has
   `ArgumentsOf`.
3. The guide does not name the two flaws of the types: a list that is asked for in two places, and null for a value with a default.
4. In SvelteKit the plugin's settings go into the project's own `tsconfig.json`. It extends a file that `svelte-kit sync` writes, so the scripts
   here run that first. `gql-tada check` also says that it skips `.svelte` files. Neither is in the guide.
5. The rest of the setup worked as the guide has it. `gql.tada` can be a dev dependency when the server is bundled, as here.

Variables that the operation does not have are ignored by the server with text. With objects the client refuses them.

### Numbers

| | Objects | gql.tada |
| --- | --- | --- |
| Client bundle of the store, all `.js` | 175,240 B | 175,240 B |
| Server bundle, all `.js` | 610,385 B | 627,416 B |
| The 31 functions with Hino's client, bundled alone, minified / gzip | 25.5 / 7.7 kB | 40.5 / 11.2 kB |
| Lines of the set, without empty ones | 498 | 881 |
| `tsc`, the 31 functions: check time, middle of three | 0.02 s | 0.17 s |
| the same: types / instantiations | 17,149 / 118,151 | 60,523 / 612,486 |
| `braceml check`, three runs | 6.6, 7.6, 8.8 s | 5.5, 7.0, 7.2 s |

The client bundles are equal because the pages ask on the server only. The third row is what a page that asks in the browser would load. `gql-tada check`
takes 1.6 s more. The whole type check reads the types of both sets in each run, so its times say little about either.

### The switch

SvelteKit 3.7 calls `typescript.config` deprecated. It is set only for the second set, whose runs print that notice. `tsconfig.json`
cannot read a variable, and `braceml check` has no option for another file, so nothing else was found that keeps the default as it is.
