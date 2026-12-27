// Made by createGraphqlTypes() of hinojs/graphql from the schema. Do not edit: run the script again.
import type { GraphqlSchema } from 'hinojs/client'

export type DateTime = string

export type JSON = unknown

export type Role = 'READER' | 'LIBRARIAN'

export interface TagInput {
  name: string
  role?: Role | null
}

export interface BookInput {
  title: string
  /** The description of the schema, when it has one. */
  year?: number | null
  tags?: TagInput[] | null
  badge?: string | null
}

export interface Node {
  __typename: 'Book' | 'Author'
  id: string
  note: string | null
  books: Book[]
  /** The arguments of the fields. Not in an answer. */
  $?: { books: { first?: number | null } }
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!' }
  /** The types that this can be. Not in an answer. */
  $on?: { Book: Book; Author: Author }
}

export interface Book {
  __typename: 'Book'
  id: string
  title: string
  year: number | null
  author: Author
  reviews: Review[]
  price: number | null
  cover: string
  note: string
  role: Role
  isbn: string
  related: Book[]
  books: Book[]
  /** The arguments of the fields. Not in an answer. */
  $?: { reviews: { first: number; after?: string | null }; price: { currency: string }; cover: { size?: number | null }; related: { first?: number }; books: { first?: number | null } }
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; price: 'Float'; role: 'Role!'; isbn: 'ID!' }
}

export interface Author {
  __typename: 'Author'
  id: string
  name: string
  books: Book[]
  note: string | null
  role: string
  isbn: string
  favourite: Book | null
  first: Book
  /** The arguments of the fields. Not in an answer. */
  $?: { books: { first?: number | null } }
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!' }
}

export interface Review {
  __typename: 'Review'
  stars: number
  text: string | null
  at: DateTime
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { at: 'DateTime!' }
}

export interface Hit {
  __typename: 'Book' | 'Author'
  /** The types that this can be. Not in an answer. */
  $on?: { Book: Book; Author: Author }
}

export interface Query {
  __typename: 'Query'
  book: Book | null
  books: Book[]
  search: Hit[]
  node: Node | null
  readers: string[]
  settings: JSON | null
  failing: string | null
  /** The arguments of the fields. Not in an answer. */
  $?: { book: { id: string }; books: { first?: number | null }; search: { text: string }; node: { id: string }; readers: { role: Role; ids?: string[] | null }; settings: { of?: JSON | null } }
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { settings: 'JSON' }
}

export interface Mutation {
  __typename: 'Mutation'
  addBook: Book | null
  removeBook: boolean | null
  /** The arguments of the fields. Not in an answer. */
  $?: { addBook: { input: BookInput }; removeBook: { id: string } }
}

export interface Subscription {
  __typename: 'Subscription'
  reviewAdded: Review | null
  count: number | null
  live: string | null
  fails: string | null
  /** The arguments of the fields. Not in an answer. */
  $?: { reviewAdded: { bookId: string }; count: { to?: number | null } }
}

export interface Schema {
  query: Query
  mutation: Mutation
  subscription: Subscription
}

/** What the client needs at run time: where each field leads, and the type of each argument. */
export const schema: GraphqlSchema<Schema> = {
  query: 'Query',
  mutation: 'Mutation',
  subscription: 'Subscription',
  types: {
    Node: { books: ['Book', { first: 'Int' }] },
    Book: { author: ['Author'], reviews: ['Review', { first: 'Int!', after: 'String' }], price: [null, { currency: 'String!' }], cover: [null, { size: 'Int' }], related: ['Book', { first: 'Int!' }], books: ['Book', { first: 'Int' }] },
    Author: { books: ['Book', { first: 'Int' }], favourite: ['Book'], first: ['Book'] },
    Query: { book: ['Book', { id: 'ID!' }], books: ['Book', { first: 'Int' }], search: ['Hit', { text: 'String!' }], node: ['Node', { id: 'ID!' }], readers: [null, { role: 'Role!', ids: '[ID!]' }], settings: [null, { of: 'JSON' }] },
    Mutation: { addBook: ['Book', { input: 'BookInput!' }], removeBook: [null, { id: 'ID!' }] },
    Subscription: { reviewAdded: ['Review', { bookId: 'ID!' }], count: [null, { to: 'Int' }] },
  },
}
