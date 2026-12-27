/**
 * The schema of the store, as text for `buildSchema` of `graphql`. Only types are here. The resolvers are
 * classes in other files. The largest size of each list is in `list-sizes.ts`.
 *
 * The decisions behind it: SCHEMA.md
 */
export const typeDefs = `
  """
  An amount of money, as a whole number of cents: 1290 is 12.90. The store has one currency, see
  Query.currency. A discount is negative.
  """
  scalar Money

  """A moment, as ISO 8601 text in UTC: 2026-12-27T09:30:00.000Z"""
  scalar DateTime

  # ---- The catalogue ----

  type Category {
    id: ID!
    "The name in the address of its page."
    slug: String!
    name: String!
    description: String
    "Null for a category at the top."
    parent: Category
    children: [Category!]!
    "The products of this category and of its children."
    products(
      filter: ProductFilter
      sort: ProductSort! = NEWEST
      first: Int! = 24
      after: String
    ): ProductPage
  }

  type Product {
    id: ID!
    "The name in the address of its page."
    slug: String!
    name: String!
    description: String!
    "A word on its card, such as 'New'. Null for none."
    badge: String
    category: Category!
    "The price of its cheapest variant."
    priceFrom: Money!
    "Whether any variant is in stock."
    inStock: Boolean!
    "The first photo. Null when it has none."
    photo: Photo
    "A photo is uploaded by the route for uploads, not by a mutation."
    photos: [Photo!]!
    variants: [Variant!]!
    "The average of its reviews, from 1 to 5. Null when it has none."
    rating: Float
    reviewCount: Int!
    "The newest first."
    reviews(minRating: Int! = 1, first: Int! = 5, after: String): ReviewPage
    "Other products of its category."
    related(first: Int! = 4): [Product!]!
    "False for a product that only an admin sees."
    published: Boolean!
    """
    Whether addReview would take a review from the caller: they have bought it and have not reviewed it yet.
    False for a guest. It depends on the caller, so ask it for one product, not in a list.
    """
    viewerCanReview: Boolean!
  }

  type Photo {
    id: ID!
    url: String!
    "What the photo shows, for who cannot see it."
    alt: String!
    width: Int!
    height: Int!
  }

  "What is sold: a product in one size and one colour, for example."
  type Variant {
    id: ID!
    product: Product!
    sku: String!
    "Empty when the product has one variant only."
    options: [VariantOption!]!
    price: Money!
    "Subscription.stockChanged tells when it changes."
    stock: Int!
    "What the store pays for it. FORBIDDEN for who is no admin. Null when it is not known."
    supplierPrice: Money
  }

  type VariantOption {
    "Such as 'Size'."
    name: String!
    "Such as 'XL'."
    value: String!
  }

  type Review {
    id: ID!
    product: Product!
    "From 1 to 5."
    rating: Int!
    title: String!
    text: String!
    "Null when the account was removed."
    author: Reviewer
    createdAt: DateTime!
  }

  "What everybody may know of a customer."
  type Reviewer {
    id: ID!
    name: String!
  }

  type ProductPage {
    items: [Product!]!
    "Give it as 'after' to get the next page. Null at the end."
    next: String
    "How many there are on all pages. It is counted only when it is asked for."
    total: Int!
  }

  type ReviewPage {
    items: [Review!]!
    next: String
    total: Int!
  }

  enum ProductSort {
    NEWEST
    PRICE_UP
    PRICE_DOWN
    RATING
  }

  "Each field makes the list shorter. One that is left out, or null, does not."
  input ProductFilter {
    text: String
    minPrice: Money
    maxPrice: Money
    minRating: Int
    inStock: Boolean! = false
  }

  "What the search box offers while somebody types."
  union Suggestion = Product | Category

  # ---- The cart ----

  "The cart of the caller. It has no id, since nobody can ask for the cart of somebody else."
  type Cart {
    lines: [CartLine!]!
    "How many pieces, over all products."
    itemCount: Int!
    "Before vouchers."
    subtotal: Money!
    total: Money!
  }

  interface CartLine {
    id: ID!
    "What the line adds to the total."
    total: Money!
  }

  type ProductLine implements CartLine {
    id: ID!
    total: Money!
    variant: Variant!
    quantity: Int!
    unitPrice: Money!
    "Why the line cannot be ordered as it is. Null when it can."
    problem: LineProblem
  }

  type VoucherLine implements CartLine {
    id: ID!
    "Negative."
    total: Money!
    code: String!
    "Such as '10% off'."
    label: String!
  }

  enum LineProblem {
    SOLD_OUT
    "There are some, but fewer than the quantity of the line."
    NOT_ENOUGH
  }

  input CartLineChange {
    lineId: ID!
    "0 removes the line. A voucher can only be removed."
    quantity: Int!
  }

  # ---- Orders ----

  type Address {
    name: String!
    street: String!
    "A second line, such as a floor."
    extra: String
    postcode: String!
    city: String!
    "Two letters, ISO 3166-1: BG"
    country: String!
  }

  input AddressInput {
    name: String!
    street: String!
    extra: String
    postcode: String!
    city: String!
    country: String!
  }

  type Order {
    id: ID!
    status: OrderStatus!
    "Each state it has had and since when, the oldest first."
    history: [OrderEvent!]!
    items: [OrderItem!]!
    address: Address!
    "What the customer wrote for the store."
    note: String
    "Zero or negative."
    discount: Money!
    total: Money!
    "The newest payment. Null when none was started."
    payment: Payment
    customer: Customer!
    placedAt: DateTime!
  }

  enum OrderStatus {
    "It waits for its payment."
    PENDING
    PAID
    SHIPPED
    CANCELLED
  }

  type OrderEvent {
    status: OrderStatus!
    at: DateTime!
  }

  "The name and the price are those of the day of the order."
  type OrderItem {
    id: ID!
    name: String!
    options: [VariantOption!]!
    quantity: Int!
    unitPrice: Money!
    total: Money!
    "Null when it is not sold any more."
    product: Product
  }

  type Payment {
    id: ID!
    status: PaymentStatus!
    amount: Money!
  }

  enum PaymentStatus {
    "The provider has not said yet how it ended."
    OPEN
    SUCCEEDED
    FAILED
  }

  type OrderPage {
    items: [Order!]!
    next: String
    total: Int!
  }

  type Customer {
    id: ID!
    name: String!
    email: String!
  }

  input CheckoutInput {
    address: AddressInput!
    "The total that the customer saw. If it is another one now, nothing is ordered."
    expectedTotal: Money!
    "What the form of a payment provider would give. The payment is faked: see SCHEMA.md."
    paymentToken: String!
    note: String
    "Whether the next checkout starts with this address."
    keepAddress: Boolean! = true
  }

  type Checkout {
    order: Order!
    """
    Null, with an error on this field, when the payment could not be started. The order is placed all the
    same and waits for payOrder.
    """
    payment: Payment
  }

  # ---- The account ----

  "Who is signed in."
  type Viewer {
    id: ID!
    name: String!
    email: String!
    role: Role!
    "The address that was kept at the last checkout."
    lastAddress: Address
    "The newest first. Without 'status', all of them."
    orders(status: [OrderStatus!], first: Int! = 10, after: String): OrderPage
    order(id: ID!): Order
  }

  enum Role {
    CUSTOMER
    ADMIN
  }

  input SignUpInput {
    name: String!
    email: String!
    password: String!
  }

  type SignedIn {
    viewer: Viewer!
    "The cart of the account, with what was in the cart before the sign-in. Null when both were empty."
    cart: Cart
  }

  input ReviewInput {
    productId: ID!
    rating: Int!
    title: String!
    text: String! = ""
  }

  # ---- The admin ----

  "What an admin reads. It sees products that are not published, and the orders of everybody."
  type Admin {
    "The products with the least stock first."
    products(text: String, maxStock: Int, published: Boolean, first: Int! = 20, after: String): ProductPage
    product(id: ID!): Product
    "The oldest first, since it has waited longest. Without 'status', all of them."
    orders(status: [OrderStatus!], first: Int! = 20, after: String): OrderPage
    order(id: ID!): Order
  }

  input ProductInput {
    name: String!
    slug: String!
    description: String! = ""
    badge: String
    categoryId: ID!
    published: Boolean! = false
    "One at least."
    variants: [VariantInput!]!
  }

  "What is left out stays as it is. Null empties 'badge' and is refused for the others."
  input ProductChanges {
    name: String
    slug: String
    description: String
    badge: String
    categoryId: ID
    published: Boolean
  }

  input VariantInput {
    "Left out for a new variant."
    id: ID
    sku: String!
    price: Money!
    options: [VariantOptionInput!]! = []
  }

  input VariantOptionInput {
    name: String!
    value: String!
  }

  input StockChange {
    variantId: ID!
    "How many came in, or a negative number for how many are gone."
    by: Int!
  }

  # ---- The start of every operation ----

  type Query {
    "ISO 4217, for every Money: EUR"
    currency: String!
    "Null when nobody is signed in."
    viewer: Viewer
    "Null when nothing was put in it yet."
    cart: Cart
    "The categories at the top."
    categories: [Category!]!
    category(slug: String!): Category
    products(
      filter: ProductFilter
      sort: ProductSort! = NEWEST
      first: Int! = 24
      after: String
    ): ProductPage
    product(slug: String!): Product
    suggestions(text: String!, first: Int! = 6): [Suggestion!]
    "FORBIDDEN for who is no admin."
    admin: Admin
  }

  # Every mutation can fail, so every one can be null. What went wrong is in 'errors'.
  type Mutation {
    signUp(input: SignUpInput!): SignedIn
    signIn(email: String!, password: String!): SignedIn
    signOut: Boolean

    "Adds to the line of the variant when there is one."
    addToCart(variantId: ID!, quantity: Int! = 1): Cart
    "All of the changes or none."
    changeCart(changes: [CartLineChange!]!): Cart
    applyVoucher(code: String!): Cart

    "Makes an order of the cart, empties the cart, and starts the payment."
    checkout(input: CheckoutInput!): Checkout
    "Starts another payment for an order that is PENDING."
    payOrder(id: ID!, paymentToken: String!): Order
    "Only while it is PENDING."
    cancelOrder(id: ID!): Order
    "One for each product, from who has bought it."
    addReview(input: ReviewInput!): Review

    # For an admin only.
    createProduct(input: ProductInput!): Product
    updateProduct(id: ID!, changes: ProductChanges!): Product
    "Changes the variants that have an id and adds the others. Those that are not named stay."
    saveVariants(productId: ID!, variants: [VariantInput!]!): Product
    removePhoto(id: ID!): Product
    "All of the changes or none. It answers with the variants, in the order of the changes."
    changeStock(changes: [StockChange!]!): [Variant!]
    "Only an order that is PAID."
    shipOrder(id: ID!): Order
  }

  type Subscription {
    """
    The variants of a product as they are now: once at the start, and again each time the stock of one of
    them has changed. So a client that connects again has missed nothing that still counts.
    """
    stockChanged(productId: ID!): [Variant!]
  }
`
