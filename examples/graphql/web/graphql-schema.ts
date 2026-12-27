// Made by createGraphqlTypes() of hinojs/graphql from the schema. Do not edit: run the script again.
import type { GraphqlSchema } from 'hinojs/client'

export interface Author {
  __typename: 'Author'
  name: string
  books: Book[]
}

export interface Book {
  __typename: 'Book'
  id: string
  title: string
  author: Author
  borrower: string | null
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!' }
}

export interface Review {
  __typename: 'Review'
  bookId: string
  stars: number
  text: string | null
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { bookId: 'ID!' }
}

export interface Query {
  __typename: 'Query'
  version: string | null
  me: string | null
  books: Book[] | null
  book: Book | null
  stock: number | null
  /** The arguments of the fields. Not in an answer. */
  $?: { books: { first?: number | null }; book: { id: string }; stock: { id: string } }
}

export interface Mutation {
  __typename: 'Mutation'
  login: string | null
  logout: boolean | null
  addReview: Review | null
  addBook: Book | null
  removeBook: boolean | null
  /** The arguments of the fields. Not in an answer. */
  $?: { login: { name: string; password: string }; addReview: { bookId: string; stars: number; text?: string | null }; addBook: { title: string; author: string }; removeBook: { id: string } }
}

export interface Subscription {
  __typename: 'Subscription'
  reviewAdded: Review | null
  /** The arguments of the fields. Not in an answer. */
  $?: { reviewAdded: { bookId: string } }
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
    Author: { books: ['Book'] },
    Book: { author: ['Author'] },
    Query: { books: ['Book', { first: 'Int' }], book: ['Book', { id: 'ID!' }], stock: [null, { id: 'ID!' }] },
    Mutation: { login: [null, { name: 'String!', password: 'String!' }], addReview: ['Review', { bookId: 'ID!', stars: 'Int!', text: 'String' }], addBook: ['Book', { title: 'String!', author: 'String!' }], removeBook: [null, { id: 'ID!' }] },
    Subscription: { reviewAdded: ['Review', { bookId: 'ID!' }] },
  },
}
