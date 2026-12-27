// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import type { GraphQLResolveInfo } from 'graphql'
import type { Context } from 'hono'
import { feed, Mutation, Query, ResolveField, Resolver, Subscription } from '../../src/graphql/index.js'
import { Roles, UseGuards } from '../../src/index.js'

interface Book {
  id: string
}

@Resolver('Book')
@UseGuards(() => true)
export class Fits {
  @Query()
  books(args: { first: number }, c: Context, info: GraphQLResolveInfo) {
    return [args.first, c.req.path, info.fieldName]
  }

  @Mutation('remove')
  @Roles('librarian')
  async removeBook(args: { id: string }) {
    return args.id
  }

  @Subscription()
  async *added(args: { first: number }, c: Context) {
    for await (const book of feed<Book>(c, (push) => () => push({ id: '1' }))) yield [args.first, book.id]
  }

  @ResolveField()
  author(book: Book, _args: unknown, c: Context, info: GraphQLResolveInfo) {
    return [book.id, c.req.path, info.fieldName]
  }
}

export class DoesNotFit {
  // @ts-expect-error: the second parameter is the Hono context
  @Query()
  books(_args: unknown, first: number) {
    return first
  }

  // @ts-expect-error: the second parameter is the Hono context
  @Subscription()
  async *added(_args: unknown, first: number) {
    yield first
  }

  // @ts-expect-error: the first parameter is the object that has the field
  @ResolveField()
  author(_args: unknown, _c: Context, info: GraphQLResolveInfo) {
    return info.fieldName
  }

  // @ts-expect-error: a method, since `@UseGuards()` is for methods
  @Query()
  me = () => 'ada'
}

// @ts-expect-error: the name of the type, and not a class
Resolver(DoesNotFit)
