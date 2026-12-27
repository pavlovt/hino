# M49, steps 3 and 4: the typed client, used for the first time

Tried on 2026-12-27 on Windows with `hinojs` 0.56.0, TypeScript 7.1.2 and `braceml check` 0.8.1.

The store has 31 operations as GraphQL text, in `store-api/operations/`. Each is now also a function in
`src/lib/operations/` that asks with an object. This file says what worked, what did not, and what was awkward.

## In short

- 28 of the 31 say exactly what the text says. 3 say it another way. None is impossible.
- One of the 3 asks for a field more than its text. The other 2 get the same answer.
- The types of the answers were right in every case that was compared.
- The type errors are the weak side. A wrong field is always found, but the message often does not name it, and
  one such message had 3,000 characters and more.

## Two sets of the operations

The pages import `#lib/operations/...`. `imports` in `package.json` has two folders for it: `operations/` (objects, the default),
and `operations-tada/` (GraphQL text with gql.tada) under the condition `operations-tada`. `STORE_OPERATIONS=tada` makes `vite.config.ts`
give that condition to Vite (`build` and `dev`) and, through `svelte-kit sync`, to the type check. [TADA.md](TADA.md#the-whole-store-on-gqltada)
says what the second set showed.

```powershell
$env:STORE_OPERATIONS = 'tada'   # unset, or 'objects', for the queries as objects
pnpm --filter store typecheck
pnpm --filter store build        # into the same folder `build`
```

## The parts

| File | What it is |
| --- | --- |
| `store-api/scripts/write-types.ts` | writes `src/lib/graphql-schema.ts` and `src/lib/schema.graphql`: `pnpm --filter store-api write:types` |
| `store-api/test/graphql-schema.test.ts` | fails when one of the two is old, or when `operations/` needs a GraphQL generator |
| `src/lib/gql.ts` | the one client, and what an error of the endpoint means |
| `src/lib/server/refusals.ts` | gives such an error to SvelteKit, in a `load` and in a form action |
| `src/lib/operations/` | the 31 functions |
| `store-api/test/typed-operations.test.ts` | runs the text and the function, and compares the answers |
| `test/operations.types.ts` | compares the types. It is checked by `typecheck` and never run |

Biome of the repository does not read `integrations/`, so no formatter rewrites `graphql-schema.ts`.

## The 31 operations

"Exactly" means: the same fields under the same names, the same arguments, and the same answer.

| Operation | Said | Note |
| --- | --- | --- |
| Layout | exactly | |
| Suggestions | exactly | a union, `'about:description'` |
| Home | exactly | an alias twice |
| Catalogue | exactly | conditions, see below |
| ProductDetails | exactly | |
| ProductReviews | exactly | |
| StockChanged | exactly | a subscription; its first event was compared |
| CartDetails | exactly | an interface |
| AddToCart | exactly | |
| ChangeCart | exactly | |
| ApplyVoucher | exactly | |
| **CheckoutDetails** | another way | two selections of `lines` are joined by hand |
| Checkout | exactly | with `partial: true` |
| PayOrder | exactly | |
| Orders | exactly | |
| OrderDetails | exactly | |
| Account | exactly | |
| CancelOrder | exactly | |
| SignUp | exactly | |
| SignIn | exactly | |
| SignOut | exactly | |
| AddReview | exactly | |
| AdminProducts | exactly | |
| **AdminProduct** | another way | needs a `__typename` that the text does not have |
| **AdminOrders** | another way | a list where the text has one value |
| AdminOrder | exactly | |
| CreateProduct | exactly | |
| SaveProduct | exactly | two mutations, and a condition |
| RemovePhoto | exactly | |
| ChangeStock | exactly | |
| ShipOrder | exactly | |

Two things hold for the exact ones too:

- **Defaults of variables** (`$first: Int = 24`) are not in the query. They are defaults of the function, or they are
  left out and the default of the schema counts.
- **`@include` and `@skip`** are no longer in the text. The flag decides in JavaScript, so `Catalogue` sends one of two
  texts, and not one text with flags.

### AdminProduct

```graphql
admin {
  product(id: $id) @include(if: $edit) { ...ProductForm }
}
```

```ts
admin: { __typename: true, product: id !== undefined && { $: { id }, ...productForm } }
```

Without an id nothing else is asked of `admin`. For the text the server then answers `admin: {}`. The client throws before it
sends anything: `hino client: no field of Admin is asked for.` The compiler does not see it. The guide says so, but it
is found only when the page for a new product is opened.

`admin: id !== undefined && { ... }` would be the short way out, and it is **wrong** here: `admin` is the field that
refuses who is no admin, and then nobody is refused. So the object asks for `__typename`.

### CheckoutDetails

The text asks for `lines` in a fragment and again beside it, and GraphQL joins the two. A spread does not. The second
`lines` would replace the first, **without an error**. The fields are then gone from the type too, so a page that
reads them does not compile.

```graphql
cart {
  ...CartSummary                               # has lines { ...LineSummary }
  lines { id ... on ProductLine { problem } }
}
```

```ts
cart: {
  ...cartSummary,
  lines: {
    ...lineSummary,
    id: true,
    $on: { ProductLine: { ...lineSummary.$on.ProductLine, problem: true } },
  },
}
```

The answer is the same. But who writes it has to know what is inside the fragment, at each level.

### AdminOrders

GraphQL takes `status: PAID` for a list. The object needs `status: ['PAID']`. The answer is the same.

## What was compared

`typed-operations.test.ts` runs each query twice on one seeded store, and the answers are deeply equal, with ids and
times. Each mutation runs on two stores with the same seed, the text on one and the function on the other. There an id is
replaced by its number in the answer, and a time by "a time". 18 more cases run the other side of the conditions,
left out variables, `null`, a guest, and things that do not exist. One more has a payment that is refused, and compares the errors.

The only difference that a test has to allow is the `__typename` of `AdminProduct`.

## What was awkward

**1. No type for the arguments of a field** in 0.56.0. A function that passes them on needs one. Since 0.57.0 it is `ArgumentsOf`
of `hinojs/client`, and the store uses that. Before, `gql.ts` had this helper:

```ts
type Args<T extends { $?: object }, K extends keyof NonNullable<T['$']>> = NonNullable<T['$']>[K]
addToCart = (call: Call, args: Args<Mutation, 'addToCart'>) => ...
```

**2. A name too many in the arguments throws at run time.** Direct in `gql.query` the compiler finds it. Through a
function it cannot, as always in TypeScript with an object that is not written in place:

```ts
const wider = { variantId: '1', extra: 1 }
addToCart(call, wider) // compiles
// hino client: Mutation.addToCart has no argument "extra" in the schema file. Make the file again?
```

GraphQL text with the same variables runs, since the server ignores a variable that the query does not have. The advice
in the message is wrong here.

**3. A condition must be `false`, `null` or `undefined`.** The usual `slug && { ... }` does not compile when `slug` is a
text, because of `''`. The message for it prints the whole tree of selections. Write `slug !== undefined && { ... }`.

**4. The store's own extensions have no type.** `reason` and `issues` are `unknown`, so `gql.ts` casts them:

```ts
const { status, reason, issues = [] } = (fault?.extensions ?? {}) as { status?: number } & Partial<Refusal>
```

`Refusal` is the one type about the API that is written by hand here. The schema does not have these fields, so
GraphQL text would not give it either.

**5. Errors come in two ways.** Without `partial` they are thrown, with it they are in the answer. So there are two
functions, `refused(thrown)` and `refusedBy(errors)`.

**6. Text cannot be pasted.** A query that was tried in GraphiQL is written again by hand. `$on`, `'a:b'` and
`as const satisfies Selection<T>` have to be learned.

What was easy: arguments, aliases, lists by cursor, constants for fragments, two mutations in one object, `null` against left out,
the subscription. The 31 functions passed the type check at the first try, and one of the 31 failed at run time (`AdminProduct`).

## Errors on a page

- **In a `load`**: `await layout({ fetch }).catch(asPage)`. What the store refused becomes SvelteKit's error page with the
  status of the first error, such as 403. Anything else stays an unexpected error, and SvelteKit answers 500.
- **In a form action**: `return asForm(thrown)` in the `catch`. The page gets `form.message`, `form.reason` and
  `form.issues`. The status is now that of the store (401, 404), and not always 400 as before.
- **The checkout** does not throw for a failed field, because the order may be placed all the same:

```ts
const { data, errors } = await checkout({ fetch }, { input })
const placed = data?.checkout // the order is placed, also when `payment` is null
if (!placed) {
  const found = refusedBy(errors) // why it was not
}
```

Tried in the built app, without JavaScript: the home page, a category with a search, "Add to cart", a variant that does not
exist (404 and the message), a wrong password (401 and the message), and a sign-in that joins the carts.
`checkout` has no page yet. A test runs it.

## What the type errors look like

**Good: a constant with `as const satisfies`.**

```
catalogue.ts:11:3
Object literal may only specify known properties, but 'pricefrom' does not exist in type 'Selection<Product>'.
Did you mean to write 'priceFrom'?
```

Each query that uses the constant then reports the same mistake again.

**Poor: the same mistake written in the query.** `descripton: true` in `ProductDetails`:

```
catalogue.ts:112:9
No overload matches this call.
  The last overload gave the following error.
    Type 'true' is not assignable to type 'never'.
```

The place is right. The text does not name the field, does not say that the schema lacks it, and suggests nothing. Two
cases of a union that clash (`description` as `String!` and `String`) give the **same** words.

**Bad: a query with a condition, or a missing argument.** The error is at the parent, and its text repeats the type of the
whole selection in each line, many times. The name is in the last two lines:

```
+page.server.ts:17:9
No overload matches this call.
  The last overload gave the following error.
    Type 'false | { $: { slug: string; }; name: true; products: { readonly $: ... (some 700 characters)
      Type '{ $: { slug: string; }; name: true; products: ... (the same again, three times)
            The types of 'products.items.prize' are incompatible between these types.
              Type 'true' is not assignable to type 'never'.
```

The mistake was five lines higher, in a constant without `satisfies`. This one word gave two errors with 7,000 characters
together.

**Good: a wrong value of an enum**, `Type '"BEST"' is not assignable to type 'ProductSort | undefined'`, and everything
**after** the query, such as `'found.category' is possibly 'null' or 'undefined'`.

"No overload matches" comes from the two forms of each method, with and without `partial`.

Not looked at: completion and hover in an editor.

## The rule of the plan

- **No generator** for the queries as objects. `graphql-schema.test.ts` reads the imports of `operations/`, and the dependencies
  of `store`, where gql.tada is the only such tool. It is there for the second set.
- **A field that the schema does not have fails the type check.** `prize: true` in `src/routes/+page.server.ts`: exit
  code 1, `+page.server.ts:17:9`, the message above with `'products.items.prize'`. The `@ts-expect-error` cases of
  `test/operations.types.ts` keep watching this in CI: when such a mistake is accepted, the check fails.
- **A field that the query did not ask for fails in a BraceML template.** `{product.slug}` in `+page.svelte`, exit code 1:

```
src\routes\+page.svelte:19:41
Error: Property 'slug' does not exist on type '{ id: string; name: string; variants: { id: string; stock: number; }[]; }'.
```

- **The type reaches the page** through `PageProps`, with nothing written by hand between. The message above shows it, and
  `test/operations.types.ts` compares `PageServerData`.

Both mistakes were tried with `braceml check`, the second half of `pnpm --filter store typecheck`, and taken back.

## The time of the type checker

`pnpm --filter store typecheck`, with the build of `store-api` in it (2.3 s when it was measured alone):

| | Three runs | The middle one |
| --- | --- | --- |
| before | 7.7 s, 9.3 s, 10.5 s | 9.3 s |
| after | 7.2 s, 7.6 s, 11.3 s | 7.6 s |

The runs differ by 4 s among themselves, so no cost can be seen. It did not get faster either.

`tsc --extendedDiagnostics` for the 31 functions alone: 0.06 to 0.08 s of checking, 18,308 types, 176,584 instantiations,
32 MB. The file of the schema alone: 0.002 s, 985 types, 172 instantiations.

## Verdict

A query as an object is good enough for a front end of this size. Every operation can be said, the answers are the same, the types are
right, it costs no time, and there is no tool beside `tsc`.

It has a price, and the price is in the errors. A mistake is found at once, but what the compiler says about it is
often "`true` is not `never`" or a page of types. Somebody who does not know the client will not understand it. GraphQL text has
messages such as `Cannot query field "prize" on type "Product"`. Two mistakes are also not found by the compiler: an object
of which nothing is asked, and a selection that replaces another in a spread (that one shows when the page reads the field).

gql.tada, the second choice, would keep the text, the joining of fragments, `@include` and pasting from GraphiQL. It was not tried
when this was written. Now it runs the whole store too, as the second set: see [TADA.md](TADA.md#the-whole-store-on-gqltada). By Hino's guide, TypeScript 7 does not load its plugin, and its editor support did not run on Windows. It
would add a second check beside `braceml check`. For a team that lives in GraphiQL, or shares its queries with other clients,
text is still the better choice.

So: keep the objects, and repair these before the design is called finished, in this order:

1. The messages. The name of the field should be in the error, as `NotEmpty` of the client already does with
   `'ask for a field here'`. One signature in place of two overloads may remove the first lines.
2. The object of which nothing is asked: ask for `__typename` in its place and leave it out of the answer, or refuse it
   in the compiler.
3. Export a type for the arguments of a field.
