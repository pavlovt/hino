/** The schema behind `graphql-schema.ts`, which test/graphql/types.test.ts keeps equal to what it gives. */
export const typeDefs = `
  scalar DateTime
  scalar JSON

  enum Role { READER LIBRARIAN }

  input TagInput {
    name: String!
    role: Role
  }

  input BookInput {
    title: String!
    "The description of the schema, when it has one."
    year: Int
    tags: [TagInput!]
    badge: String
  }

  interface Node {
    id: ID!
    note: String
    books(first: Int): [Book!]!
  }

  type Book implements Node {
    id: ID!
    title: String!
    year: Int
    author: Author!
    reviews(first: Int!, after: String): [Review!]!
    price(currency: String!): Float
    cover(size: Int = 100): String!
    note: String!
    role: Role!
    isbn: ID!
    related(first: Int! = 4): [Book!]!
    books(first: Int): [Book!]!
  }

  type Author implements Node {
    id: ID!
    name: String!
    books(first: Int): [Book!]!
    note: String
    role: String!
    isbn: String!
    favourite: Book
    first: Book!
  }

  type Review {
    stars: Int!
    text: String
    at: DateTime!
  }

  union Hit = Book | Author

  type Query {
    book(id: ID!): Book
    books(first: Int): [Book!]!
    search(text: String!): [Hit!]!
    node(id: ID!): Node
    readers(role: Role!, ids: [ID!]): [String!]!
    settings(of: JSON): JSON
    failing: String
  }

  type Mutation {
    addBook(input: BookInput!): Book
    removeBook(id: ID!): Boolean
  }

  type Subscription {
    reviewAdded(bookId: ID!): Review
    count(to: Int = 2): Int
    live: String
    fails: String
  }
`

export const scalars = { DateTime: 'string' }
