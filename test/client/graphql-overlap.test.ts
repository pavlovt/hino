// Fields with one name in the answer: what the types refuse is what a server refuses, and nothing else.
import { buildSchema, parse, validate } from 'graphql'
import { expect, test } from 'vitest'
import { createGraphqlClient, type Selection } from '../../src/client/index.js'
import { typeDefs } from './graphql-fixture.js'
import { type Author, type Book, schema } from './graphql-schema.js'

const gql = createGraphqlClient(schema)
const server = buildSchema(typeDefs)
const refusals = (query: string) => validate(server, parse(query)).map(({ message }) => message)

const $ = { text: 'a' }
const id = { id: '7' }
const wide = true as boolean
const card = { title: true, author: { name: true } } as const satisfies Selection<Book>
const bookNote = { note: true } as const satisfies Selection<Book>
const authorNote = { note: true, name: true } as const satisfies Selection<Author>

/** Each has a mistake on one line of its own, which the compiler has to find. */
const refused = {
  'null in one case alone': () =>
    // @ts-expect-error
    gql.document('query', { search: { $, $on: { Book: { note: true }, Author: { note: true } } } }),
  'the same from two constants': () =>
    // @ts-expect-error
    gql.document('query', { search: { $, $on: { Book: bookNote, Author: { ...authorNote } } } }),
  'the same where it may be left out': () =>
    // @ts-expect-error
    gql.document('query', { search: { $, $on: { Book: { note: wide }, Author: { note: true } } } }),
  'an enum and a string': () =>
    // @ts-expect-error
    gql.document('query', { search: { $, $on: { Book: { role: true }, Author: { role: true } } } }),
  'an ID and a string': () =>
    // @ts-expect-error
    gql.document('query', { search: { $, $on: { Book: { isbn: true }, Author: { isbn: true } } } }),
  'an object and a list, by aliases': () =>
    gql.document('query', {
      // @ts-expect-error
      search: { $, $on: { Book: { 'x:author': { id: true } }, Author: { 'x:books': { id: true } } } },
    }),
  'an object that may be null in one': () =>
    gql.document('query', {
      // @ts-expect-error
      search: { $, $on: { Book: { 'x:author': { id: true } }, Author: { 'x:favourite': { id: true } } } },
    }),
  'a plain value and an object': () =>
    // @ts-expect-error
    gql.document('query', { search: { $, $on: { Book: { 'x:title': true }, Author: { 'x:first': card } } } }),
  'a field inside the objects of two cases': () =>
    gql.document('query', {
      // @ts-expect-error
      search: { $, $on: { Book: { 'x:author': { note: true } }, Author: { 'x:first': { note: true } } } },
    }),
  'another field outside the cases': () =>
    // @ts-expect-error
    gql.document('query', { node: { $: id, id: true, $on: { Book: { 'id:isbn': true } } } }),
  '`__typename` under the name of a field': () =>
    // @ts-expect-error
    gql.document('query', { search: { $, 'title:__typename': true, $on: { Book: { title: true } } } }),
  'null in the interface alone': () =>
    // @ts-expect-error
    gql.document('query', { node: { $: id, note: true, $on: { Book: { note: true } } } }),
  'arguments outside the cases and in one': () =>
    gql.document('query', {
      // @ts-expect-error
      node: { $: id, books: { $: { first: 1 }, id: true }, $on: { Book: { books: { id: true } } } },
    }),
  'the same arguments, since each is a variable of its own': () =>
    gql.document('query', {
      node: {
        $: id,
        books: { $: { first: 1 }, id: true },
        // @ts-expect-error
        $on: { Book: { books: { $: { first: 1 }, id: true } } },
      },
    }),
  'a field inside, outside the cases and in one': () =>
    gql.document('query', {
      // @ts-expect-error
      node: { $: id, books: { 'x:title': true }, $on: { Book: { books: { 'x:note': true } } } },
    }),
  'two fields under one alias': () =>
    // @ts-expect-error
    gql.document('query', { books: { 'x:title': true, 'x:note': true } }),
  'an alias with the name of a field': () =>
    // @ts-expect-error
    gql.document('query', { books: { title: true, 'title:note': true } }),
  'two root fields under one alias': () =>
    // @ts-expect-error
    gql.document('query', { 'x:book': { $: id, id: true }, 'x:node': { $: id, id: true } }),
}

const accepted = {
  'null in one case alone, under another name': () =>
    gql.document('query', {
      search: { $, __typename: true, $on: { Book: { note: true }, Author: { 'about:note': true } } },
    }),
  'other fields and other arguments of the same shape': () =>
    gql.document('query', {
      search: {
        $,
        $on: {
          Book: { 'x:cover': { $: { size: 1 } }, 'y:related': { $: { first: 1 }, id: true } },
          Author: { 'x:name': true, 'y:books': { $: { first: 2 }, id: true } },
        },
      },
    }),
  'other fields inside the objects of two cases': () =>
    gql.document('query', {
      search: { $, $on: { Book: { 'x:author': { name: true } }, Author: { 'x:first': card } } },
    }),
  'one that is left out': () =>
    gql.document('query', {
      search: { $, $on: { Book: { id: true, note: false }, Author: { note: true } } },
    }),
  'the same field outside the cases and in one': () =>
    gql.document('query', {
      node: {
        $: id,
        id: true,
        books: { id: true },
        $on: { Book: { id: true, books: { title: true } }, Author: { note: true } },
      },
    }),
  'one constant for a case and a field': () =>
    gql.document('query', { search: { $, $on: { Book: card } }, book: { $: id, ...card }, books: card }),
  '`__typename` in both': () =>
    gql.document('query', {
      search: { $, __typename: true, $on: { Book: { __typename: true, title: true } } },
    }),
}

test.each(Object.entries(refused))('refused by both: %s', (_name, document) => {
  const messages = refusals(document().query)
  expect(messages).toHaveLength(1)
  expect(messages[0]).toContain('conflict')
})

test.each(Object.entries(accepted))('taken by both: %s', (_name, document) => {
  expect(refusals(document().query)).toEqual([])
})

test('a subscription is one field for both', () => {
  // @ts-expect-error
  const two = gql.document('subscription', { count: true, live: true })
  // @ts-expect-error
  const own = gql.document('subscription', { __typename: true })
  expect(refusals(two.query)).toEqual(['Anonymous Subscription must select only one top level field.'])
  expect(refusals(own.query)).toEqual([
    'Anonymous Subscription must not select an introspection top level field.',
  ])
  expect(refusals(gql.document('subscription', { count: true, live: false }).query)).toEqual([])
})
