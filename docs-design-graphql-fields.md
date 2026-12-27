# Design: M45 part 4, decorated resolvers and guards on a field

For the builder (Opus). It replaces "Part 4" of `docs-design-graphql.md` (lines 422 to 524), which was written
before M44 was built; where the two differ, this one counts, and section 10 says why. Line numbers are of the
branch `m45-gql` at `ae3aaa5`.

Checked in the sources, not from memory:

- `graphql` 16.15.0 (`node_modules/graphql/execution/execute.js`): a field's resolver is
  `fieldDef.resolve ?? exeContext.fieldResolver` (line 713); `executeField` gets the concrete object type as
  `parentType` (702), so `info.parentType` is never an interface or a union; the root fields of a mutation run one
  after another (`executeFieldsSerially`, 608) and of a query in one synchronous loop (656); the items of a list
  are completed in one synchronous `Array.from` (935); an error of a field makes it `null`, and makes its parent
  `null` when the field is not nullable (`handleFieldError`, 798). `subscribe.js:373` reads
  `fieldDef.subscribe ?? exeContext.subscribeFieldResolver`.
- Hino has no interceptors and no exception filters (`docs/for-agents.md:19-21`); `grep` finds neither in `src/`.
- Not run: no test, build or type check was run for this design (measurements were running on the machine).

## 1. Decisions in one place

1. The schema stays GraphQL's own (text or `GraphQLSchema`). The classes only attach methods to it.
2. Five decorators in `hinojs/graphql`: `@Resolver(type?)`, `@Query(name?)`, `@Mutation(name?)`,
   `@Subscription(name?)`, `@ResolveField(name?)`.
3. `@UseGuards()`, `@Roles()`, `@Public()`, `@SetMetadata()`, `createDecorator()` and `@Permission()` are the
   core's own, unchanged, on a `@Resolver()` class or on a decorated method.
4. One new option, `fieldGuards`: guards for every field of `Query`, `Mutation` and `Subscription` that is not
   `@Public()`. No mode switch. `guards` and `public` keep their M44 meaning (the door of the endpoint).
5. A field's guards run **once for a request and a field**, whatever the number of rows or aliases. A guard does
   not get the arguments.
6. A refusal is that field's error (`UNAUTHENTICATED`, `FORBIDDEN`), the answer is `200`, other fields are answered.
7. `@Use()`, `@RateLimit()`, `@Idempotent()`, `@BodyLimit()` and `webhookSignature()` on a field stop the boot.
8. No interceptors and no filters are added: Hino has none for routes either.
9. `run.ts`, `errors.ts`, `purpose.ts`, `limits.ts`, `cost.ts`, `page.ts` do not change. The core changes by about
   35 lines (section 5).

## 2. The public API

```ts
// hinojs/graphql, new exports
export function Resolver(type?: string): ClassDecorator        // makes the class injectable, a singleton
export function Query(name?: string): RootFieldDecorator       // method: (args, c, info)
export function Mutation(name?: string): RootFieldDecorator    // method: (args, c, info)
export function Subscription(name?: string): RootFieldDecorator // method: (args, c, info); runs from part 5 on
export function ResolveField(name?: string): TypeFieldDecorator // method: (parent, args, c, info)
export function graphqlFields(app: App): readonly GraphqlFieldInfo[]

export interface GraphqlFieldInfo {
  readonly endpoint: string            // the `path` option of its graphql()
  readonly type: string                // 'Query', 'Book', ...
  readonly name: string                // the field
  readonly resolver: Class | undefined // undefined: the schema's own `resolve`
  readonly handlerName: string | undefined
  readonly guards: readonly GuardLike[] // fieldGuards, the class's, the method's. Empty when public or unguarded
  readonly public: boolean             // `@Public()` was said
  readonly nullable: boolean           // false: a refusal empties the parent
}

// GraphqlOptions, one new option
/** Guards for each field of Query, Mutation and Subscription that is not `@Public()`, in front of the field's own. */
fieldGuards?: GuardLike[]
```

`name` defaults to the method's name. The decorator types constrain the method, as `route()` does in
`src/http/decorators.ts:122`:
`<This, V extends (this: This, args: any, c: Context<any, any, any>, info: GraphQLResolveInfo) => unknown>` for a
root field, with `parent: any` in front for `@ResolveField()`. Methods only (no arrow properties): the core's
`@UseGuards()` is typed for classes and methods.

`core`, one addition to a public class: `ExecutionContext.field?: { readonly type: string; readonly name: string }`,
`undefined` for a route.

### The example (goes into `examples/graphql` and the guide)

```ts
const schema = buildSchema(`
  type Book { id: ID!  title: String!  author: Author  borrower: String }
  type Author { name: String! }
  type Query { books(first: Int = 10): [Book!]  me: String  version: String }
  type Mutation { login(name: String!, password: String!): String  removeBook(id: ID!): Boolean }
`)

@Resolver('Book')
class BookResolvers {
  private library = inject(Library)
  private app = inject(App)

  @Query()
  books(args: { first: number }) { return this.library.page(args.first) }

  @Query('me')
  whoAmI(_args: unknown, c: Context) { return CurrentUser.get(c).name }

  @Mutation() @Roles('librarian')
  removeBook(args: { id: string }) { return this.library.remove(args.id) }

  @ResolveField()                                  // Book.author, one call for all rows
  author(book: Book, _args: unknown, c: Context) { return this.app.resolve(Authors, c).get(book.authorId) }

  // Not a root field, so `fieldGuards` are not its guards: it names the one that reads the role.
  // It runs once for the request, not for each book.
  @ResolveField() @UseGuards(RolesGuard) @Roles('librarian')
  borrower(book: Book) { return book.borrower }
}

@Resolver() @Public()
class OpenResolvers {
  private sessions = inject(Sessions)
  @Query() version() { return '1.4.0' }
  @Mutation() login(args: { name: string; password: string }) { return this.sessions.open(args) }
}

const app = await createApp({
  requireGuards: true,
  plugins: [
    auth({ ... }),
    graphql({
      schema,
      resolvers: [BookResolvers, OpenResolvers],
      public: true,                                // no guard in front of the endpoint: `login` is open
      fieldGuards: [SignedIn, RolesGuard],         // every other root field
    }),
  ],
})
```

An anonymous `{ version books { title } }` is answered `200` with
`{ data: { version: '1.4.0', books: null }, errors: [{ message, path: ['books'], locations, extensions: { code: 'UNAUTHENTICATED', status: 401 } }] }`.

The simpler shape stays the common one: `graphql({ schema, resolvers, guards: [SignedIn] })` (or the app's
`guards`) closes the endpoint as in M44, and `@Roles()`/`@UseGuards()` on fields come on top. There, a request
without a caller is still the `401` of the mount, before any query is read.

## 3. Which class answers which field

- **A class with `@Resolver()`** answers only with its decorated methods. `@Query()`, `@Mutation()` and
  `@Subscription()` name a field of that root type, in any `@Resolver()` class. `@ResolveField()` names a field of
  the class's `type`, so it needs `@Resolver('Type')`. Undecorated methods are plain methods, never matched by name.
- **A class without `@Resolver()`** is M44's: methods and function properties matched by name, `(args, c, info)`,
  root types only. Nothing about it changes. It gets `fieldGuards` like any root field, and can have no guard,
  role or `@Public()` of its own.
- Both kinds may be in one `resolvers` list. The same field twice stops the boot (the existing `answeredBy`).
- A base class may carry decorated methods; `@Resolver()` on the subclass decides the type. Metadata is read with
  `getMembersWith` and `memberLevels` (`src/metadata.ts`), as for routes.
- Every class is a singleton, as today (`instanceOf`, `table.ts:50`). The method is called by its name on the
  instance at each call, as today (`table.ts:112`), so a spy still works.

## 4. Guards on a field

### Which guards a field has

| Field | Guards, in order | `@Public()` takes off |
| --- | --- | --- |
| of `Query`, `Mutation`, `Subscription` | `fieldGuards`, the class's, the method's | all of them |
| of another type (`@ResolveField()`) | the class's, the method's | the class's |

The class's and the method's lists, the metadata (method over class, subclass over base) and the three checks of
`@Public()` are computed by the **same code as for a route** (section 5, `accessOf`): `assertNotTakenOff`,
`assertRolesNotTakenOff`, `assertOpenOnPurpose`, and `together` for inherited lists.

The app's `guards` and the option `guards` are in front of the endpoint, as the mount has them today
(`app.ts:905-925`); they are not copied to fields. With `public: true` none of them runs, so what a field needs
is listed in `fieldGuards` (a plugin cannot read the app's `guards`, and silently adding them would be a guess).

`fieldGuards` do not run for a field of another type: it is reached only through a root field. They do not run
for introspection (`__schema`, `__type`, `__typename` have resolvers of GraphQL's own), so with `public: true` and
`introspection: true` anybody reads the schema, exactly as in M44. The doc comment of `fieldGuards` and the guide
say so.

### What a guard sees

A guard gets the core's `ExecutionContext`, built once for the run:

| | on a field |
| --- | --- |
| `context.c` | the Hono context of the request, the one the endpoint's guards and the resolvers get |
| `context.field` | `{ type: 'Mutation', name: 'removeBook' }` (new; `undefined` on a route) |
| `context.getMetadata(key)` | the method's value over the class's: `@Roles()`, `@SetMetadata()`, `createDecorator()` |
| `context.getClass()` / `getHandler()` | the resolver class / its method (the M44 class for an undecorated field) |
| `context.get(Token)` | a provider, request-scoped ones in the scope of this request |
| `context.route` | a row made at boot with `placeRoute(path, cls, guards, methodName, metadata)`, then `method: 'POST'` and `handler: cls.prototype[methodName]`; `path` is the endpoint's |

So `SignedIn`, `RolesGuard` (`src/auth/index.ts:179-210`) and the guard of `@Permission()`
(`src/auth/permissions.ts:221-230`) work unchanged: they read `context.c` and `getMetadata` only (checked).
A guard does **not** get the field's arguments or the parent: a decision for one record is a call in the method,
as in a handler (`decide` of M36). That is what lets one run answer for all rows.

Guards are compiled once at boot with the core's `compileGuard` (`router.ts:915`): a class is created by the
container, a request-scoped one is resolved for each run.

### How often, and the order

For a field with guards the table's resolver is:

```ts
const state = ran(c).get(row)            // WeakMap<Context, Map<FieldRow, true | Promise<void>>>
if (state === true) return call(source, args, c, info)          // synchronous, as an unguarded field
return (state ?? start(row, c)).then(() => call(source, args, c, info))
```

`start` runs the guards in order, throws `new ForbiddenException()` for `false`, stores the promise, and replaces
it with `true` when it resolves. A rejected promise stays, so every later ask of that field in the request gets
the same refusal. A field **without** guards gets the plain resolver of today: no map, no promise, nothing new on
its path.

- 1,000 books with a guarded `borrower`: the guards run once; the 1,000 rows wait on one promise (GraphQL starts
  them in one synchronous loop). Ten aliases of one root field: once.
- A mutation's root fields run one after another, so a guard of the second runs after the first has finished
  (`login` first, then a guarded field, sees the session if the application set it on `c`).
- A refusal of one mutation field does not stop the next: GraphQL goes on. The guide says so.

### What a refused field answers

Nothing new in `errors.ts`: the guard's error is thrown inside `fieldResolver` (`run.ts:68`) and takes the way of
a resolver's error (`errorsOf`, `errors.ts:171`).

- `UnauthorizedException` → `{ message: <detail or title>, path, locations, extensions: { code: 'UNAUTHENTICATED', status: 401 } }`.
- `false`, or `ForbiddenException` → `code: 'FORBIDDEN', status: 403`. Other exceptions below 500 by `CODES`
  (`errors.ts:37`), with the fields of the application's problem; `mapError` is asked as for a route.
- A `GraphQLError` that the guard throws is sent as it is (it is noted as on purpose, `purpose.ts:31`).
- Anything else is a fault of the guard: logged once per failed field (ten lines for a request at most), answered
  `Internal error` / `INTERNAL`.
- The field is `null`, the HTTP status is `200`, no `WWW-Authenticate` header is sent (headers of an exception
  belong to a whole answer). A refusal below 500 writes no log line, as for a route.
- A refused field that is not nullable empties its parent, and a root field with `!` empties `data`: GraphQL's
  rule for any error. No boot check and no warning: `nullable` is in `graphqlFields()` for a test of the
  application, and the guide says "a field that may be refused is nullable".
- A refused non-root field in 1,000 rows is 1,000 errors in the answer. It is bounded by `cost`, and left so.

### Interceptors, filters, and the other route decorators

- **Interceptors:** none. For a route their place is `@Use()` middleware, which wraps a request and a `Response`;
  a field has neither. `@Use()` on a resolver class or a field **stops the boot**: "middleware wraps a request and
  its answer; a field is a part of one. Put it in `middleware` of the app, or do the work in the method."
- **Filters:** none. An error of a guard or a method goes through the app's and the plugins' `mapError`
  (`App._resolveError`, `errors.ts:208`), as today.
- `@RateLimit()`: stops the boot. "The limit counts requests. Limit the endpoint, and bound a query with `cost`."
- `@Idempotent()`: stops the boot. "It keeps and replays a whole HTTP answer, and a mutation is a part of one."
- `@BodyLimit()`: stops the boot. "The endpoint has `bodyLimit`."
- `webhookSignature()` (any guard in `SENDER_GUARDS`) in `fieldGuards`, on a class or a field: stops the boot. It
  signs a request body.
- `@Permission()`: works, it is `UseGuards(Guard)` (`permissions.ts:235`).

The keys are read by name, as the core does (`router.ts:818`): `createMetaKey('rateLimit')`,
`createMetaKey('idempotent')`, and `MIDDLEWARE`, `BODY_LIMIT` from `src/http/decorators.ts`.

## 5. The core: what changes, what does not

All internal but `ExecutionContext.field`. About 35 lines; no behaviour of a route, a mount or an M44 resolver
class changes.

1. **`src/http/guards.ts`**: `ExecutionContext` gets an optional fourth constructor argument and
   `readonly field: ExecutionField | undefined`; `ExecutionField` is exported from `hinojs`.
2. **`src/http/router.ts`**
   - Lines 520 and 522 (the class's guards and metadata) and 536-559 (the member's, `isPublic`, the three
     asserts, the list) move, unchanged, into an exported `@internal accessOf(cls, name)` that returns
     `{ guards /* class's then member's; only sender guards when public */, metadata, public }`.
     `collectRoutes` calls it and puts `settings.guards` in front as today. The builder may keep the per-class
     part computed once. Proof: every existing test of routes and guards passes untouched.
   - `saysAccess` (426) also counts `member.has(createMetaKey('graphqlField'))`, so a subclass method that is
     decorated again says `@Public()` itself.
   - `compileGuard` (915) and `aboutRoutes` (821) get `export` and `@internal`.
   - `offRoute(cls, controllers, resolvers = [])`: `heirs` is taken from both lists; a member is in place when a
     controller heir has `ROUTES` for it **or** a resolver heir has `graphqlField` for it. The two existing
     messages keep their text; a sentence is appended at the end ("For a GraphQL field: `@Resolver()` on the
     class, `@Query()`, `@Mutation()` or `@ResolveField()` on the method, and the class in `resolvers` of
     graphql()."). `assertOnRoutes` passes the list through.
3. **`src/app.ts`**: `_fieldClasses = new Set<Class>()` and `_requireGuards = false` on `App` (set from
   `options.requireGuards` where `_serving` is set); lines 1245 and 1257 pass `[...app._fieldClasses]` to
   `assertOnRoutes` / `offRoute`. Line 897 does not change.

Why this is enough: the router of the endpoint is made at `app.ts:1143`, after the singletons exist and before
`plugin.setup` (1226) and the check of all classes (1245). There it adds its `@Resolver()` classes to
`_fieldClasses`. So a guard on a decorated field passes the check, and a guard on a method that is no field
("it would do nothing") still stops the boot, by the core's own rule and message.

## 6. `src/graphql`: what changes

- **New `decorators.ts`**: the five decorators and two keys, `createMetaKey<{ type?: string }>('graphqlResolver')`
  on the class and `createMetaKey<{ kind: 'Query' | 'Mutation' | 'Subscription' | 'field'; name?: string }>('graphqlField')`
  on the member. `@Resolver()` also sets `INJECTABLE` with `Scope.DEFAULT`, as `@Controller()` does
  (`decorators.ts:113`). A second field decorator on one method throws when it is applied.
- **New `fields.ts`**: reads the decorators into rows, runs the boot checks of section 7, compiles the guard
  chain and the memo of section 4, keeps the rows for `graphqlFields(app)` in a module `WeakMap<App, ...>`
  (appended for each endpoint).
- **`table.ts`**: `collectFields(schema, options, app)` splits `resolvers` by `getClassMeta(cls, RESOLVER)`.
  Undecorated classes take today's loop, unchanged. Decorated ones give table entries for any object type.
  Afterwards every root-field entry is wrapped with the chain when it has guards. The "nothing answers" check
  (118-129) stays and gets a second hint ("or `@Query()` in a `@Resolver()` class"). A `Subscription` method is
  still not put into the table; its row and compiled chain are kept for part 5.
- **`index.ts`**: `fieldGuards`, the exports, the doc comments. **`request.ts`**: passes the options to
  `collectFields`. Nothing else.

## 7. The boot: when the schema is checked against the decorators

All at `createRouter` (`request.ts:89`), that is while `createApp` runs, after `assertSchema`, before the app
listens. Each stops the boot with `hinojs/graphql: Class.method ...` and what to change:

1. a class in `resolvers` with `@Controller()`;
2. a class without `@Resolver()` that has a field decorator, or `aboutRoutes` finds a decorator on it or on a
   member: "add `@Resolver()`" (else the guard would be ignored until line 1245 says "no controller");
3. `@Resolver('X')`: `X` is not in the schema; is an interface or a union ("GraphQL asks the object type: write
   the method in a base class and a `@Resolver()` class for each type"); is a root type (use `@Query()`);
4. `@ResolveField()` in a class without a type; a `@Resolver()` class with no decorated method;
5. the field is not in the type (the message lists the type's fields, at most ten);
6. the field has its own `resolve` (or `subscribe`) in the schema; two methods answer one field; a root field
   that nothing answers (the last three exist, and now cover decorated classes and other types);
7. a scope other than the default (exists);
8. `@Use()`, `@RateLimit()`, `@Idempotent()`, `@BodyLimit()` on the class or a field; a sender guard on a field
   or in `fieldGuards`;
9. `@Public()` on a class or a field while the endpoint is not `public: true`: "the endpoint's guards have run
   already, so the field would not be open. Set `public: true` and list the guards in `fieldGuards`.";
10. `@Roles()` on a field (or its class) where every guard **of the field** is a sender guard or in
    `READS_NO_ROLES`, or there is none. The endpoint's guards do not count: they run with the row of the mount
    and cannot read a field's roles, and `fieldGuards` are not guards of a `@ResolveField()`. Message: add
    `RolesGuard` to `fieldGuards` (root fields) or to `@UseGuards()` of the class or the field;
11. `fieldGuards` and a root field with its own `resolve` in the schema: the entry cannot guard it without
    changing the schema. "Move it to a class in `resolvers`.";
12. **`requireGuards`** (`app._requireGuards`) and `public: true`: every field of `Query`, `Mutation` and
    `Subscription` has a guard or `@Public()`, or the boot stops with the list, as `assertGuarded` does
    (`router.ts:769`). Without `public: true` the mount's check (`app.ts:926`) covers the fields, as today.
13. the core, later (`app.ts:1245`): a guard, role or `@Public()` on a method of a `@Resolver()` class that is no
    field; a `@Resolver()` class that is in no `resolvers`.

## 8. Limits, cost and the request scope

- Tokens, depth, root fields, introspection, the application's rules and `cost` are decided before `execute`
  (`request.ts:148-158`), so before any guard. A query over a limit is `422` whoever asks; a refusal by a guard
  never lowers a cost, and a refused field costs what it would have cost. Nothing to change, and no order to choose.
- `maxRootFields` (10) is the most root fields in a request, so the most runs of `fieldGuards` chains; aliases
  of one field share one run.
- The cache of parsed queries holds documents, not results or guard decisions: the memo is by `Context`.
- **Request scope:** a request-scoped guard (`context.get(cls)`) and what a method takes with
  `app.resolve(Token, c)` are in the scope of the request (`scopeFor(c)`), the same one as the endpoint's guards.
  It ends when the mount's handler does (`app.ts:1136`, `1156`, the fix of 0.52.0), after `execute` has finished.
  A `Loader` asked by a guard and by a method is the same loader. Resolver classes stay singletons.
- The memo `WeakMap<Context, Map>` goes with the context. Nothing is kept between requests.

## 9. Build steps, in order

1. **Core.** Section 5. No test of `test/app.test.ts`, `test/http`, `test/auth` changes; add the tests of the
   core in section 11. Stop here if `accessOf` cannot be cut out without changing a result.
2. **Decorators and the table without guards.** `decorators.ts`, the decorated branch of `collectFields`, checks
   1 to 7 of section 7, `graphqlFields`. A decorated class answers what an M44 class answers.
3. **Guards.** `fields.ts` chain and memo, `fieldGuards`, `ExecutionContext.field`, checks 8 to 13.
4. **Types.** `test/types`: a root method with a wrong second parameter and a `@ResolveField()` without a parent
   do not compile.
5. **Example and guide.** `examples/graphql` gets the decorated classes (its header says "there is no
   `@Resolver()`" today); `docs/graphql.md`: a section "Guards on a field", and lines 103-105 and 405 corrected;
   `docs/coming-from-nest.md` and `docs/for-agents.md`: `@ResolveField()`, `(args, c, info)` in place of `@Args()`
   and `@Context()`, guards once for a field; `docs/guards.md`: `context.field`; the lines of
   `docs/comparison.md`. Guide blocks are compiled by `check:guides`.
6. **Release.** 0.54.0 (new functionality, nothing breaks), the changelog, and the "done" note of part 4 in
   `PLAN.md` with what differed from this design.

## 10. What was settled, and why

| Question | Settled | Reason |
| --- | --- | --- |
| Do classes make the schema? | No | The plan's choice. Code first needs a type for every argument and result. |
| The name for a field of another type | `@ResolveField()` | The plan keeps Nest's names where the meaning is the same. Nest's `@Field()` declares a property of a type in code first, which is not this. The earlier sketch had `@Field()`. |
| Arguments | `(args, c, info)`, `(parent, args, c, info)` | M44's order for root fields, so a decorator on an M44 method changes nothing; GraphQL's own order for the rest. No parameter decorators. |
| Undecorated methods in a `@Resolver()` class | Not matched by name | One rule for a class. A helper with the name of a field would become an unguarded resolver. |
| `@Query()` in `@Resolver('Book')` | Allowed | Nest's habit: one class for the queries and the fields of a type. `@Query()` always means the type `Query`. |
| `@Subscription()` now or in part 5 | Now, without running | M44 already wants a method for a field of `Subscription`; a `@Resolver()` class could not give one otherwise. |
| The endpoint and its fields | `fieldGuards`, no mode | The sketch had `guard: 'endpoint' \| 'fields'`, which changed what `guards` means. Here every option has one meaning, and both may be used. |
| The app's `guards` on fields | Not copied | A plugin does not see them, and `public: true` says "none of them". What runs is what is written. |
| What `@Public()` needs | `public: true` on the endpoint | On a route it means open to everybody. Behind the endpoint's guards it would not be. |
| How often a guard runs | Once for a request and a field, root fields too | One rule; 1,000 rows and ten aliases cost one run. The sketch ran a root field's guards at each ask. |
| Arguments for a guard | None | They would break "once", and a guard of a route gets no validated input either. One record is decided in the method. |
| Guard on a field of a list's items | Allowed, once for the field | The plan's two choices were refuse or once. Refusing would forbid `@Roles()` on `Book.borrower`, the commonest use. |
| A guarded field that is not nullable | Allowed, no warning | A warning at every boot is noise, and a stop would refuse most existing schemas. `nullable` is in the table. |
| `@Roles()` and the endpoint's guards | The reader must be a guard of the field | The endpoint's guards run with the mount's row and cannot see the field's roles: without the check the role would be ignored. |
| Interceptors and filters | Not added | Hino has none; `@Use()` and `mapError` take their places, and only `mapError` fits a field. |
| `@Use()`, `@RateLimit()`, `@Idempotent()`, `@BodyLimit()` | Refused at boot | Each is about a whole request or answer. None ignored. |
| Permissions of M36 | `@Permission()` works; one record in the method | Its guard reads the request only. |
| Where the table is kept | `WeakMap<App, ...>` in `src/graphql` | No field on `App` for one plugin. M44's "no WeakMap" was about M44. |
| Guards for a field resolved in the schema | Not possible; `fieldGuards` with one stops the boot | Guarding it means changing or wrapping the schema's functions. Move it to a class. |
| Introspection under `public: true` | As M44: open when `introspection: true` | No change of M44's behaviour; said where `fieldGuards` is documented. |
| A class that is controller and resolver | Refused | Two shapes of arguments in one class, and two tables for its guards. |

## 11. Tests that must exist

`test/graphql/resolvers.test.ts` (decorators and table):

- a decorated class answers `Query`, `Mutation` and a field of another type; `@Query('name')`; `this` is the
  instance; a spy on the method is called; an M44 class and a decorated one in one list;
- an undecorated method of a `@Resolver()` class answers nothing (and the field is reported as unanswered);
- a base class's `@ResolveField()` in two `@Resolver()` subclasses;
- each boot check of section 7, 1 to 7, by its message; `graphqlFields(app)` for the example, row by row.

`test/graphql/field-guards.test.ts`:

- refused root field: `200`, the field `null`, the other field answered, `UNAUTHENTICATED`/401 and
  `FORBIDDEN`/403 with `path`; `false` is `FORBIDDEN`; a guard's `GraphQLError` as it is; a guard that throws an
  `Error` is `INTERNAL` and one log line; a mapped error of the application (`mapError`);
- order: `fieldGuards`, class, method, then the method; the method is not called after a refusal;
- once: a list of 1,000 rows with a guarded `@ResolveField()` runs the guard once, also when refused; three
  aliases of one root field run it once; two requests run it twice;
- a mutation: the second field's guard runs after the first field has finished; a refused first does not stop the second;
- `ExecutionContext`: `field`, `getMetadata` (method over class), `getClass`, `getHandler`, `c` is the resolver's
  `c`; `RolesGuard` with `@Roles()` on a field and on the class; `@Permission()` on a field; a `createDecorator()` value;
- a request-scoped guard and `app.resolve()` in the method get the same request-scoped instance, and
  `onRequestEnd` runs once, after the answer;
- `@Public()`: takes off `fieldGuards` and the class's guards; stops the boot without `public: true`, with a
  guard of its own, with `@Roles()`, and for a base's `@Public()` under a subclass with guards (the three asserts);
- `requireGuards`: stops with the list under `public: true`; passes with `fieldGuards` or `@Public()`; an M44
  class is covered by `fieldGuards`;
- checks 8 to 11 of section 7 by their messages;
- a non-nullable refused field empties its parent, and `nullable` is `false` in the table;
- limits: a query over `cost` or `maxDepth` is `422` and no guard ran; an unguarded field returns no promise
  (the resolver's own value is returned synchronously).

Core (`test/app.test.ts` or beside the existing checks of `offRoute`):

- `@UseGuards()` on a decorated field in `resolvers` boots; on an undecorated method of a `@Resolver()` class
  stops the boot; a `@Resolver()` class with a guard that is in no `resolvers` stops the boot, both with the
  appended sentence; the existing messages still match;
- `ExecutionContext.field` is `undefined` on a route; every existing test of `collectRoutes` passes unchanged.

`examples/graphql/app.test.ts`: anonymous `login` and `version`, a refused `books`, a librarian's `borrower`.

## 12. What part 5 (subscriptions) needs from this

- `@Subscription()` and its row exist; the compiled chain of a `Subscription` field is kept and exported inside
  `src/graphql` as one function, `guardField(row, c): true | Promise<void>`. Part 5 calls it in
  `subscribeFieldResolver` before the method, so guards run once, at the start, and a refusal is an ordinary
  answer before the first event.
- `ExecutionContext.field` is `{ type: 'Subscription', name }` there. `fieldGuards`, `@Public()`, `@Roles()` and
  `requireGuards` already cover the fields of `Subscription` (section 7, checks 9 to 12).
- The memo is keyed by the Hono context. One request is one operation over server-sent events, so it holds. A
  transport with many operations on one context (`graphql-ws`) needs a key for each operation: the memo takes the
  key as an argument for that reason.
- What happens when a session ends during a stream, the limits on open subscriptions and the end at shutdown are
  part 5's; nothing here decides them.
- The check "a `Subscription` field needs a method or a `subscribe`" stays in `table.ts`; today the endpoint
  refuses a subscription with `400` (`request.ts:153`), so no guarded field is reachable unguarded meanwhile.

## 13. What the build changed

- **Check 12 (`requireGuards`) applies once a class in `resolvers` has `@Resolver()`**, and not to every endpoint
  that is `public: true`. As written it would have stopped apps of 0.53 with `requireGuards`, `public: true` and
  plain classes, which cannot say `@Public()`; a test of M44 (`access` in `test/graphql/graphql.test.ts`) has such
  an app. There `public: true` stays the word for all fields.
- **`accessOf` has a third argument**, what `classAccess(cls)` returns, so that the part of the class is computed
  once and its errors come in the order they had.
- **`page.ts` changes after all**: its lines that find the path of the endpoint are a function, `endpointOf`, which
  `context.route.path` of a guard needs too. The app's prefix is not known while the router is made, so the row of
  a guard is completed with the first request and not at boot.
- **Check 2 sees the base classes too.** A class without `@Resolver()` that inherits a guard on a method stops the
  boot. In 0.53 it started, and the guard did not run.
- `guardField(row, c, key = c)` takes the key of the memo as its third argument. The rows are in the `WeakMap` of
  `fields.ts`, where part 5 finds those of `Subscription`.
- `ExecutionContext.getHandler()` for a class without `@Resolver()` is the function on the instance where the
  method is a property, since the prototype has none.
- A `@ResolveField()` method written as `(args, c)` compiles, because `args` is `any`. With `info` as a third
  parameter it does not. No boot check: `(parent, args)` is right and has as many parameters. The guide says it.
- The message of check 12 has a remedy for each kind of field: a plain class and a `resolve` in the schema cannot
  take a decorator.
