// Compile-time checks of `send` and `listen`, of the options and of `ArgumentsOf`. Checked by `pnpm typecheck` and
// never run. The three kinds of documents are written by hand, as their packages declare them on 2026-12-27.
import type { DocumentNode } from 'graphql'
import {
  type ArgumentsOf,
  createGraphqlClient,
  type GraphqlCallOptions,
  type GraphqlFault,
  type GraphqlStreamOptions,
  type Selection,
  type TypedDocument,
} from '../../src/client/index.js'
import { type Author, type Book, type Mutation, type Query, schema } from '../client/graphql-schema.js'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const same = <A, B>(_equal: Equal<A, B>) => {}
type Partly<T> = { data: T | null; errors: GraphqlFault[] }

/** `DocumentTypeDecoration` and `TypedDocumentNode` of `@graphql-typed-document-node/core`. */
interface Decoration<R, V> {
  __apiType?: (variables: V) => R
}
interface TypedDocumentNode<R, V> extends DocumentNode, Decoration<R, V> {}
/** `TadaDocumentNode` of gql.tada 1.11: the same, and what it knows of its fragments. */
interface TadaDocumentNode<R, V, D = void> extends DocumentNode, Decoration<R, V> {
  [$tada.definition]?: D
}
declare namespace $tada {
  const definition: unique symbol
}
/** What GraphQL Code Generator writes with `documentMode: 'string'`. */
declare class TypedDocumentString<R, V> extends String implements Decoration<R, V> {
  __apiType?: NonNullable<Decoration<R, V>['__apiType']>
  private value
  __meta__?: Record<string, any>
  constructor(value: string, __meta__?: Record<string, any>)
  toString(): string & Decoration<R, V>
}

type Answer = { book: { title: string } | null }
type Variables = { id: string; first?: number | null }
declare const tada: TadaDocumentNode<Answer, Variables, { fragment: 'F' }>
declare const node: TypedDocumentNode<Answer, Variables>
declare const string: TypedDocumentString<Answer, Variables>
declare const bare: TadaDocumentNode<Answer, {}>
declare const exact: TypedDocumentString<Answer, { [key: string]: never }>
declare const loose: TypedDocumentNode<Answer, { first?: number }>
declare const anything: DocumentNode

const gql = createGraphqlClient(schema)
declare const held: GraphqlCallOptions
declare const wide: boolean

export async function answers() {
  same<Awaited<ReturnType<typeof fromTada>>, Answer>(true)
  const fromNode = await gql.send(node, { id: '7', first: null }, { name: 'Book', headers: { a: 'b' } })
  same<typeof fromNode, Answer>(true)
  const fromString = await gql.send(string, { id: '7' })
  same<typeof fromString, Answer>(true)
  const partly = await gql.send(string, { id: '7' }, { partial: true })
  same<typeof partly, Partly<Answer>>(true)
  const either = await gql.send(tada, { id: '7' }, held)
  same<typeof either, Answer | Partly<Answer>>(true)

  // Without a variable that is needed, there may be no second argument.
  const none = await gql.send(bare)
  same<typeof none, Answer>(true)
  await gql.send(exact)
  await gql.send(loose)
  await gql.send(loose, { first: 1 })
  const noneButPartly = await gql.send(bare, undefined, { partial: true })
  same<typeof noneButPartly, Partly<Answer>>(true)

  // Nothing is known of these, unless it is said.
  const unknown = await gql.send(anything, { a: 1 })
  same<typeof unknown, unknown>(true)
  await gql.send('{ failing }')
  const said = await gql.send('{ failing }' as TypedDocument<{ failing: string | null }, {}>)
  same<typeof said, { failing: string | null }>(true)

  const events = gql.listen(tada, { id: '7' }, { retry: false })
  same<typeof events, AsyncIterable<Answer>>(true)
  same<ReturnType<typeof partlyEvents>, AsyncIterable<Partly<Answer>>>(true)
  gql.listen(bare)
}
const fromTada = () => gql.send(tada, { id: '7' })
const partlyEvents = () => gql.listen(node, { id: '7' }, { partial: true })

export function mistakes() {
  // @ts-expect-error: a variable is needed
  gql.send(tada)
  // @ts-expect-error: the same
  gql.send(node, {})
  // @ts-expect-error: the same, of a subscription
  gql.listen(string)
  // @ts-expect-error: of another type
  gql.send(tada, { id: 7 })
  // @ts-expect-error: of another type
  gql.send(string, { id: '7', first: 'a' })
  // @ts-expect-error: a name too many
  gql.send(node, { id: '7', frist: 1 })
  // @ts-expect-error: a stream option of a query
  gql.send(node, { id: '7' }, { partial: true, retry: false })
  // @ts-expect-error: a selection is no document
  gql.send({ failing: true })
}

/** One signature: what is answered depends on the options. */
export async function options(stream: GraphqlStreamOptions, some: Pick<GraphqlCallOptions, 'fetch'>) {
  type Failing = { failing: string | null }
  const none = await gql.query({ failing: true })
  same<typeof none, Failing>(true)
  const without = await gql.query({ failing: true }, { ...some, name: 'A' })
  same<typeof without, Failing>(true)
  const whole = await gql.query({ failing: true }, { partial: false })
  same<typeof whole, Failing>(true)
  const partly = await gql.query({ failing: true }, { ...some, partial: true })
  same<typeof partly, Partly<Failing>>(true)
  const either = await gql.query({ failing: true }, held)
  same<typeof either, Failing | Partly<Failing>>(true)
  const byFlag = await gql.query({ failing: true }, wide ? { partial: true } : {})
  same<typeof byFlag, Failing | Partly<Failing>>(true)
  const events = gql.subscription({ live: true }, stream)
  type Live = { live: string | null }
  same<typeof events, AsyncIterable<Live | Partly<Live>>>(true)
  const removed = await gql.mutation({ removeBook: { $: { id: '1' } } }, held)
  same<typeof removed, { removeBook: boolean | null } | Partly<{ removeBook: boolean | null }>>(true)
}

/** `''` and `0` leave a field out, as `false` does. */
export async function conditions(slug: string, count: number) {
  const answer = await gql.query({
    book: slug && { $: { id: slug }, title: true, year: count && true },
    books: { title: count && true },
  })
  same<typeof answer, { book?: { title: string; year?: number | null } | null; books: { title?: string }[] }>(
    true,
  )
  void ({ author: slug && { name: true } } satisfies Selection<Book>)
  // @ts-expect-error: a text that is not empty
  gql.query({ failing: slug })
}

/** A function that passes the arguments on. */
export const addBook = (args: ArgumentsOf<Mutation, 'addBook'>) =>
  gql.mutation({ addBook: { $: args, id: true } })
export const books = (args?: ArgumentsOf<Query, 'books'>) => gql.query({ books: { $: args, title: true } })
same<ArgumentsOf<Query, 'book'>, { id: string }>(true)
// @ts-expect-error: a field without arguments
export type None = ArgumentsOf<Query, 'failing'>

/** The parameters of a method, for a function around it. */
export const asked: Parameters<typeof gql.query>[0] = { failing: true, books: { title: true } }

/** Constants of the type `Selection<Book>` itself: what is written beside them is checked, and so is their type. */
export function open(some: Selection<Book>, author: Selection<Author>, all: Selection<Query>) {
  void gql.query({ books: { $: { first: 1 }, ...some, author: { name: true }, reviews: false } })
  void gql.query({ ...all, failing: true, books: wide && some })
  void gql.query({ search: { $: { text: '' }, $on: { Author: { ...author, first: some } } } })
  // @ts-expect-error: a field beside it
  gql.query({ books: { ...some, titel: true } })
  // @ts-expect-error: a field below it
  gql.query({ books: { ...some, author: { name: true, nam: true } } })
  // @ts-expect-error: the argument beside it
  gql.query({ book: { $: { id: 7 }, ...some } })
  // @ts-expect-error: the argument that is missing
  gql.query({ book: some })
  // @ts-expect-error: a selection of another type
  gql.query({ books: author })
}
