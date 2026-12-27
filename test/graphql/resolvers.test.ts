// `@Resolver()` classes: which method answers which field, and what stops the boot.
import { buildSchema, GraphQLObjectType, GraphQLSchema, GraphQLString } from 'graphql'
import type { Context } from 'hono'
import { describe, expect, test, vi } from 'vitest'
import {
  type GraphqlOptions,
  graphql,
  graphqlFields,
  Mutation,
  Query,
  ResolveField,
  Resolver,
  Subscription,
} from '../../src/graphql/index.js'
import {
  App,
  Controller,
  createApp,
  Injectable,
  inject,
  Public,
  Roles,
  Scope,
  UseGuards,
} from '../../src/index.js'
import { Loader } from '../../src/loader/index.js'

const TEXT = `
  interface Named { name: String }
  type Book implements Named { name: String, author: Author, shout(times: Int = 1): String }
  type Author implements Named { name: String }
  union Thing = Book | Author
  enum Kind { A }
  type Query { books(first: Int = 2): [Book], me: String!, things: [Thing] }
  type Mutation { rename(name: String!): String }
`

const boot = (options: Partial<GraphqlOptions>, text = TEXT) =>
  createApp({ logger: false, plugins: [graphql({ schema: buildSchema(text), ...options })] })

async function ask(app: App, query: string) {
  const response = await app.request('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-user': 'ada' },
    body: JSON.stringify({ query }),
  })
  return response.json()
}

@Injectable()
class Shelf {
  all = [{ name: 'emma' }, { name: 'persuasion' }, { name: 'sanditon' }]
}

@Resolver('Book')
class Books {
  private shelf = inject(Shelf)

  @Query()
  books(args: { first: number }) {
    return this.shelf.all.slice(0, args.first)
  }
  @Query('me')
  whoAmI(_args: unknown, c: Context) {
    return c.req.header('x-user')
  }
  @Query()
  things() {
    return this.shelf.all.map(({ name }) => ({ __typename: 'Book', name }))
  }
  @Mutation()
  rename(args: { name: string }) {
    return `renamed ${args.name}`
  }
  @ResolveField()
  author(book: { name: string }) {
    return { name: `author of ${book.name}` }
  }
  @ResolveField('shout')
  upper(book: { name: string }, args: { times: number }, c: Context) {
    return `${book.name.toUpperCase().repeat(args.times)} for ${c.req.header('x-user')}`
  }
}

describe('a @Resolver() class', () => {
  test('answers Query, Mutation and the fields of its type', async () => {
    const app = await boot({ resolvers: [Books] })
    expect(await ask(app, '{ me books { name author { name } shout(times: 2) } }')).toEqual({
      data: {
        me: 'ada',
        books: [
          { name: 'emma', author: { name: 'author of emma' }, shout: 'EMMAEMMA for ada' },
          {
            name: 'persuasion',
            author: { name: 'author of persuasion' },
            shout: 'PERSUASIONPERSUASION for ada',
          },
        ],
      },
    })
    expect(await ask(app, 'mutation { rename(name: "x") }')).toEqual({ data: { rename: 'renamed x' } })
    // Behind a union the object type decides.
    expect(await ask(app, '{ things { ... on Book { author { name } } } }')).toMatchObject({
      data: { things: [{ author: { name: 'author of emma' } }, {}, {}] },
    })
  })

  test('a spy on the method is called', async () => {
    const app = await boot({ resolvers: [Books] })
    const spy = vi.spyOn(app.container.resolve(Books), 'whoAmI').mockReturnValue('spied')
    expect(await ask(app, '{ me }')).toEqual({ data: { me: 'spied' } })
    expect(spy).toHaveBeenCalledTimes(1)
  })

  test('stands beside a class whose methods are found by name', async () => {
    @Injectable()
    class ByName {
      a = () => 'by name'
    }
    @Resolver()
    class Decorated {
      @Query()
      b() {
        return 'decorated'
      }
    }
    const app = await boot({ resolvers: [ByName, Decorated] }, 'type Query { a: String, b: String }')
    expect(await ask(app, '{ a b }')).toEqual({ data: { a: 'by name', b: 'decorated' } })
  })

  test('a method without a decorator answers nothing', async () => {
    @Resolver()
    class Half {
      @Query()
      a() {
        return 'a'
      }
      b() {
        return 'b'
      }
    }
    await expect(boot({ resolvers: [Half] }, 'type Query { a: String, b: String }')).rejects.toThrow(
      /nothing answers these fields[\s\S]*Query\.b[\s\S]*`@Query\(\)`/,
    )
  })

  test('a base class has the method for several types', async () => {
    abstract class Names {
      @ResolveField()
      name(parent: { id: string }) {
        return `${this.constructor.name} ${parent.id}`
      }
    }
    @Resolver('Cat')
    class Cats extends Names {}
    @Resolver('Dog')
    class Dogs extends Names {}
    @Resolver()
    class Roots {
      @Query()
      cat() {
        return { id: '1' }
      }
      @Query()
      dog() {
        return { id: '2' }
      }
    }
    const app = await boot(
      { resolvers: [Cats, Dogs, Roots] },
      'type Cat { name: String } type Dog { name: String } type Query { cat: Cat, dog: Dog }',
    )
    expect(await ask(app, '{ cat { name } dog { name } }')).toEqual({
      data: { cat: { name: 'Cats 1' }, dog: { name: 'Dogs 2' } },
    })
  })

  test('graphqlFields() lists the fields of every endpoint', async () => {
    class SignedIn {
      canActivate() {
        return true
      }
    }
    class Reader {
      canActivate() {
        return true
      }
    }
    @Resolver('Book')
    class Some {
      @Query()
      books() {
        return []
      }
      @Query('me')
      @Public()
      whoAmI() {}
      @ResolveField()
      @UseGuards(Reader)
      @Roles('librarian')
      author() {}
    }
    @Injectable()
    class ByName {
      things = () => []
      rename = () => 'x'
    }
    const own = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Root',
        fields: { own: { type: GraphQLString, resolve: () => 'own' } },
      }),
    })
    const app = await createApp({
      logger: false,
      plugins: [
        graphql({
          schema: buildSchema(TEXT),
          resolvers: [Some, ByName],
          public: true,
          fieldGuards: [SignedIn],
        }),
        graphql({ path: 'own', schema: own }),
      ],
    })
    const row = { endpoint: 'graphql', public: false, nullable: true }
    expect(graphqlFields(app)).toEqual([
      { ...row, type: 'Query', name: 'books', resolver: Some, handlerName: 'books', guards: [SignedIn] },
      {
        ...row,
        type: 'Query',
        name: 'me',
        resolver: Some,
        handlerName: 'whoAmI',
        guards: [],
        public: true,
        nullable: false,
      },
      { ...row, type: 'Book', name: 'author', resolver: Some, handlerName: 'author', guards: [Reader] },
      { ...row, type: 'Query', name: 'things', resolver: ByName, handlerName: 'things', guards: [SignedIn] },
      {
        ...row,
        type: 'Mutation',
        name: 'rename',
        resolver: ByName,
        handlerName: 'rename',
        guards: [SignedIn],
      },
      {
        ...row,
        endpoint: 'own',
        type: 'Root',
        name: 'own',
        resolver: undefined,
        handlerName: undefined,
        guards: [],
      },
    ])
    expect(graphqlFields(await createApp({ logger: false }))).toEqual([])
  })
})

describe('the boot', () => {
  const stops = async (cls: new () => unknown, message: string | RegExp, text = TEXT) =>
    expect(boot({ resolvers: [cls] }, text)).rejects.toThrow(message)

  test('a class that is a controller too', async () => {
    @Controller('books')
    class Both {
      @Query()
      books() {}
    }
    await stops(Both, 'hinojs/graphql: Both is in `resolvers` and has @Controller()')
  })

  test('a decorator in a class without @Resolver()', async () => {
    @Injectable()
    class Field {
      @Query()
      books() {}
    }
    @Injectable()
    class Guarded {
      @Roles('admin')
      books() {}
    }
    @Injectable()
    @Public()
    class Open {
      books() {}
    }
    class Inherits extends Guarded {}
    await stops(Field, /Field\.books has @Query\(\), and Field has no @Resolver\(\)/)
    await stops(Guarded, /Guarded\.books has @Roles\(\), and Guarded has no @Resolver\(\)/)
    await stops(Open, /Open has @Public\(\), and Open has no @Resolver\(\)/)
    await stops(Inherits, /Inherits\.books has @Roles\(\)/)
  })

  test('a type that has no fields of its own to answer', async () => {
    const withType = (type: string) => {
      @Resolver(type)
      class Some {
        @ResolveField()
        name() {}
      }
      return Some
    }
    await stops(withType('Nobody'), "@Resolver('Nobody'), and the schema has no such type")
    await stops(withType('Named'), 'Named is an interface or a union')
    await stops(withType('Thing'), 'Thing is an interface or a union')
    await stops(withType('Kind'), 'that type has no fields to answer')
    await stops(withType('Query'), 'its fields are answered with @Query()')
    await stops(withType('Mutation'), 'its fields are answered with @Mutation()')
  })

  test('a class that says too little', async () => {
    @Resolver()
    class NoType {
      @ResolveField()
      author() {}
    }
    @Resolver('Book')
    class Empty {
      author() {}
    }
    await stops(NoType, 'NoType.author has @ResolveField(), and nothing says of which type')
    await stops(Empty, 'Empty has @Resolver() and no method with')
  })

  test('a field or a type that the schema does not have', async () => {
    @Resolver('Book')
    class Wrong {
      @ResolveField()
      pages() {}
    }
    @Resolver()
    class Ticks {
      @Subscription()
      ticks() {}
    }
    @Resolver()
    class Far {
      @Query()
      z() {}
    }
    await stops(
      Wrong,
      'Wrong.pages has @ResolveField(), and Book has no field pages. It has name, author, shout.',
    )
    await stops(Ticks, 'Ticks.ticks has @Subscription(), and the schema has no Subscription type')
    const many = Array.from({ length: 11 }, (_, i) => `f${i}: Int`).join(', ')
    await stops(Far, /It has f0, .*f9, \.\.\.\.$/, `type Query { ${many} }`)
  })

  test('a field with two answers', async () => {
    @Resolver()
    class Twice {
      @Query('a')
      one() {}
      @Query('a')
      two() {}
    }
    @Injectable()
    class ByName {
      a = () => 'a'
    }
    @Resolver()
    class Once {
      @Query('a')
      one() {}
    }
    await stops(Twice, 'Twice.one and Twice.two both answer Query.a', 'type Query { a: String }')
    await expect(boot({ resolvers: [ByName, Once] }, 'type Query { a: String }')).rejects.toThrow(
      'ByName.a and Once.one both answer Query.a',
    )

    const own = { type: GraphQLString, resolve: () => 'own' }
    const book = new GraphQLObjectType({ name: 'Book', fields: { name: own } })
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({ name: 'Query', fields: { book: { type: book, resolve: () => ({}) } } }),
    })
    @Resolver('Book')
    class Name {
      @ResolveField()
      name() {}
    }
    await expect(boot({ schema, resolvers: [Name] })).rejects.toThrow(
      'Book.name has a resolver of its own in the schema, so Name.name would never run',
    )
  })

  test('a class that is no singleton', async () => {
    @Injectable({ scope: Scope.REQUEST })
    @Resolver()
    class Each {
      @Query()
      a() {}
    }
    await stops(Each, /Each is in `resolvers`, and its scope is request/, 'type Query { a: String }')
  })

  test('a method of a subscription counts, and does not run yet', async () => {
    @Resolver()
    class Live {
      @Query()
      a() {
        return 'a'
      }
      @Subscription()
      async *ticks() {
        yield { ticks: '1' }
      }
    }
    const app = await boot(
      { resolvers: [Live] },
      'type Query { a: String } type Subscription { ticks: String }',
    )
    expect(graphqlFields(app).map(({ type, name }) => `${type}.${name}`)).toEqual([
      'Query.a',
      'Subscription.ticks',
    ])
    expect(await ask(app, 'subscription { ticks }')).toMatchObject({ errors: [{}] })
  })
})

test('two decorators of a field on one method', () => {
  expect(() => {
    class Two {
      @Query()
      @Mutation()
      a() {}
    }
    return Two
  }).toThrow('the method a has @Query() and @Mutation()')
})

describe('a loader in a mutation', () => {
  let prices = new Map<string, number>()
  let calls: Array<readonly string[]> = []

  @Injectable({ scope: Scope.REQUEST })
  class Prices extends Loader<string, number> {
    protected load(ids: readonly string[]) {
      calls.push([...ids])
      return new Map(ids.map((id) => [id, prices.get(id)!]))
    }
  }

  @Resolver('Item')
  class Items {
    private app = inject(App)

    @Query()
    items() {
      return [{ id: 'x' }, { id: 'y' }]
    }
    @Mutation()
    raise() {
      for (const [id, price] of prices) prices.set(id, price + 1)
      return this.items()
    }
    @ResolveField()
    price(item: { id: string }, _args: unknown, c: Context) {
      return this.app.resolve(Prices, c).get(item.id)
    }
  }

  const ITEMS = `
    type Item { id: ID!, price: Int }
    type Query { items: [Item] }
    type Mutation { raise: [Item], own: [Item] }
  `
  /** `own` has a `resolve` in the schema, which Hino's table is not asked for. */
  async function start() {
    prices = new Map([
      ['x', 1],
      ['y', 10],
    ])
    calls = []
    const schema = buildSchema(ITEMS)
    schema.getMutationType()!.getFields().own!.resolve = () => {
      for (const [id, price] of prices) prices.set(id, price + 1)
      return [{ id: 'x' }, { id: 'y' }]
    }
    return createApp({ logger: false, plugins: [graphql({ schema, resolvers: [Items] })] })
  }
  const both = (x: number, y: number) => [{ price: x }, { price: y }]

  test('forgets its rows before each root field, and still collects inside of one', async () => {
    const app = await start()
    expect(
      await ask(
        app,
        'mutation { a: raise { price } b: own { price } ... on Mutation { c: raise { price } } }',
      ),
    ).toEqual({ data: { a: both(2, 11), b: both(3, 12), c: both(4, 13) } })
    expect(calls).toEqual([
      ['x', 'y'],
      ['x', 'y'],
      ['x', 'y'],
    ])
  })

  test('keeps them for the whole of a query', async () => {
    const app = await start()
    expect(await ask(app, '{ a: items { price } b: items { price } }')).toEqual({
      data: { a: both(1, 10), b: both(1, 10) },
    })
    expect(calls).toEqual([['x', 'y']])
  })
})
