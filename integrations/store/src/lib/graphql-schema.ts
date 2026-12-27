// Made by createGraphqlTypes() of hinojs/graphql from the schema. Do not edit: run the script again.
import type { GraphqlSchema } from 'hinojs/client'

/**
 * An amount of money, as a whole number of cents: 1290 is 12.90. The store has one currency, see
 * Query.currency. A discount is negative.
 */
export type Money = number

/** A moment, as ISO 8601 text in UTC: 2026-12-27T09:30:00.000Z */
export type DateTime = string

export interface Category {
  __typename: 'Category'
  id: string
  /** The name in the address of its page. */
  slug: string
  name: string
  description: string | null
  /** Null for a category at the top. */
  parent: Category | null
  children: Category[]
  /** The products of this category and of its children. */
  products: ProductPage | null
  /** The arguments of the fields. Not in an answer. */
  $?: { products: { filter?: ProductFilter | null; sort?: ProductSort; first?: number; after?: string | null } }
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!' }
}

export interface Product {
  __typename: 'Product'
  id: string
  /** The name in the address of its page. */
  slug: string
  name: string
  description: string
  /** A word on its card, such as 'New'. Null for none. */
  badge: string | null
  category: Category
  /** The price of its cheapest variant. */
  priceFrom: Money
  /** Whether any variant is in stock. */
  inStock: boolean
  /** The first photo. Null when it has none. */
  photo: Photo | null
  /** A photo is uploaded by the route for uploads, not by a mutation. */
  photos: Photo[]
  variants: Variant[]
  /** The average of its reviews, from 1 to 5. Null when it has none. */
  rating: number | null
  reviewCount: number
  /** The newest first. */
  reviews: ReviewPage | null
  /** Other products of its category. */
  related: Product[]
  /** False for a product that only an admin sees. */
  published: boolean
  /**
   * Whether addReview would take a review from the caller: they have bought it and have not reviewed it yet.
   * False for a guest. It depends on the caller, so ask it for one product, not in a list.
   */
  viewerCanReview: boolean
  /** The arguments of the fields. Not in an answer. */
  $?: { reviews: { minRating?: number; first?: number; after?: string | null }; related: { first?: number } }
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; priceFrom: 'Money!'; rating: 'Float' }
}

export interface Photo {
  __typename: 'Photo'
  id: string
  url: string
  /** What the photo shows, for who cannot see it. */
  alt: string
  width: number
  height: number
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!' }
}

/** What is sold: a product in one size and one colour, for example. */
export interface Variant {
  __typename: 'Variant'
  id: string
  product: Product
  sku: string
  /** Empty when the product has one variant only. */
  options: VariantOption[]
  price: Money
  /** Subscription.stockChanged tells when it changes. */
  stock: number
  /** What the store pays for it. FORBIDDEN for who is no admin. Null when it is not known. */
  supplierPrice: Money | null
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; price: 'Money!'; supplierPrice: 'Money' }
}

export interface VariantOption {
  __typename: 'VariantOption'
  /** Such as 'Size'. */
  name: string
  /** Such as 'XL'. */
  value: string
}

export interface Review {
  __typename: 'Review'
  id: string
  product: Product
  /** From 1 to 5. */
  rating: number
  title: string
  text: string
  /** Null when the account was removed. */
  author: Reviewer | null
  createdAt: DateTime
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; createdAt: 'DateTime!' }
}

/** What everybody may know of a customer. */
export interface Reviewer {
  __typename: 'Reviewer'
  id: string
  name: string
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!' }
}

export interface ProductPage {
  __typename: 'ProductPage'
  items: Product[]
  /** Give it as 'after' to get the next page. Null at the end. */
  next: string | null
  /** How many there are on all pages. It is counted only when it is asked for. */
  total: number
}

export interface ReviewPage {
  __typename: 'ReviewPage'
  items: Review[]
  next: string | null
  total: number
}

export type ProductSort = 'NEWEST' | 'PRICE_UP' | 'PRICE_DOWN' | 'RATING'

/** Each field makes the list shorter. One that is left out, or null, does not. */
export interface ProductFilter {
  text?: string | null
  minPrice?: Money | null
  maxPrice?: Money | null
  minRating?: number | null
  inStock?: boolean
}

/** What the search box offers while somebody types. */
export interface Suggestion {
  __typename: 'Product' | 'Category'
  /** The types that this can be. Not in an answer. */
  $on?: { Product: Product; Category: Category }
}

/** The cart of the caller. It has no id, since nobody can ask for the cart of somebody else. */
export interface Cart {
  __typename: 'Cart'
  lines: CartLine[]
  /** How many pieces, over all products. */
  itemCount: number
  /** Before vouchers. */
  subtotal: Money
  total: Money
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { subtotal: 'Money!'; total: 'Money!' }
}

export interface CartLine {
  __typename: 'ProductLine' | 'VoucherLine'
  id: string
  /** What the line adds to the total. */
  total: Money
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; total: 'Money!' }
  /** The types that this can be. Not in an answer. */
  $on?: { ProductLine: ProductLine; VoucherLine: VoucherLine }
}

export interface ProductLine {
  __typename: 'ProductLine'
  id: string
  total: Money
  variant: Variant
  quantity: number
  unitPrice: Money
  /** Why the line cannot be ordered as it is. Null when it can. */
  problem: LineProblem | null
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; total: 'Money!'; unitPrice: 'Money!'; problem: 'LineProblem' }
}

export interface VoucherLine {
  __typename: 'VoucherLine'
  id: string
  /** Negative. */
  total: Money
  code: string
  /** Such as '10% off'. */
  label: string
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; total: 'Money!' }
}

export type LineProblem = 'SOLD_OUT' | 'NOT_ENOUGH'

export interface CartLineChange {
  lineId: string
  /** 0 removes the line. A voucher can only be removed. */
  quantity: number
}

export interface Address {
  __typename: 'Address'
  name: string
  street: string
  /** A second line, such as a floor. */
  extra: string | null
  postcode: string
  city: string
  /** Two letters, ISO 3166-1: BG */
  country: string
}

export interface AddressInput {
  name: string
  street: string
  extra?: string | null
  postcode: string
  city: string
  country: string
}

export interface Order {
  __typename: 'Order'
  id: string
  status: OrderStatus
  /** Each state it has had and since when, the oldest first. */
  history: OrderEvent[]
  items: OrderItem[]
  address: Address
  /** What the customer wrote for the store. */
  note: string | null
  /** Zero or negative. */
  discount: Money
  total: Money
  /** The newest payment. Null when none was started. */
  payment: Payment | null
  customer: Customer
  placedAt: DateTime
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; status: 'OrderStatus!'; discount: 'Money!'; total: 'Money!'; placedAt: 'DateTime!' }
}

export type OrderStatus = 'PENDING' | 'PAID' | 'SHIPPED' | 'CANCELLED'

export interface OrderEvent {
  __typename: 'OrderEvent'
  status: OrderStatus
  at: DateTime
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { status: 'OrderStatus!'; at: 'DateTime!' }
}

/** The name and the price are those of the day of the order. */
export interface OrderItem {
  __typename: 'OrderItem'
  id: string
  name: string
  options: VariantOption[]
  quantity: number
  unitPrice: Money
  total: Money
  /** Null when it is not sold any more. */
  product: Product | null
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; unitPrice: 'Money!'; total: 'Money!' }
}

export interface Payment {
  __typename: 'Payment'
  id: string
  status: PaymentStatus
  amount: Money
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; status: 'PaymentStatus!'; amount: 'Money!' }
}

export type PaymentStatus = 'OPEN' | 'SUCCEEDED' | 'FAILED'

export interface OrderPage {
  __typename: 'OrderPage'
  items: Order[]
  next: string | null
  total: number
}

export interface Customer {
  __typename: 'Customer'
  id: string
  name: string
  email: string
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!' }
}

export interface CheckoutInput {
  address: AddressInput
  /** The total that the customer saw. If it is another one now, nothing is ordered. */
  expectedTotal: Money
  /** What the form of a payment provider would give. The payment is faked: see SCHEMA.md. */
  paymentToken: string
  note?: string | null
  /** Whether the next checkout starts with this address. */
  keepAddress?: boolean
}

export interface Checkout {
  __typename: 'Checkout'
  order: Order
  /**
   * Null, with an error on this field, when the payment could not be started. The order is placed all the
   * same and waits for payOrder.
   */
  payment: Payment | null
}

/** Who is signed in. */
export interface Viewer {
  __typename: 'Viewer'
  id: string
  name: string
  email: string
  role: Role
  /** The address that was kept at the last checkout. */
  lastAddress: Address | null
  /** The newest first. Without 'status', all of them. */
  orders: OrderPage | null
  order: Order | null
  /** The arguments of the fields. Not in an answer. */
  $?: { orders: { status?: OrderStatus[] | null; first?: number; after?: string | null }; order: { id: string } }
  /** The scalars and enums of the schema. Not in an answer. */
  $leaf?: { id: 'ID!'; role: 'Role!' }
}

export type Role = 'CUSTOMER' | 'ADMIN'

export interface SignUpInput {
  name: string
  email: string
  password: string
}

export interface SignedIn {
  __typename: 'SignedIn'
  viewer: Viewer
  /** The cart of the account, with what was in the cart before the sign-in. Null when both were empty. */
  cart: Cart | null
}

export interface ReviewInput {
  productId: string
  rating: number
  title: string
  text?: string
}

/** What an admin reads. It sees products that are not published, and the orders of everybody. */
export interface Admin {
  __typename: 'Admin'
  /** The products with the least stock first. */
  products: ProductPage | null
  product: Product | null
  /** The oldest first, since it has waited longest. Without 'status', all of them. */
  orders: OrderPage | null
  order: Order | null
  /** The arguments of the fields. Not in an answer. */
  $?: { products: { text?: string | null; maxStock?: number | null; published?: boolean | null; first?: number; after?: string | null }; product: { id: string }; orders: { status?: OrderStatus[] | null; first?: number; after?: string | null }; order: { id: string } }
}

export interface ProductInput {
  name: string
  slug: string
  description?: string
  badge?: string | null
  categoryId: string
  published?: boolean
  /** One at least. */
  variants: VariantInput[]
}

/** What is left out stays as it is. Null empties 'badge' and is refused for the others. */
export interface ProductChanges {
  name?: string | null
  slug?: string | null
  description?: string | null
  badge?: string | null
  categoryId?: string | null
  published?: boolean | null
}

export interface VariantInput {
  /** Left out for a new variant. */
  id?: string | null
  sku: string
  price: Money
  options?: VariantOptionInput[]
}

export interface VariantOptionInput {
  name: string
  value: string
}

export interface StockChange {
  variantId: string
  /** How many came in, or a negative number for how many are gone. */
  by: number
}

export interface Query {
  __typename: 'Query'
  /** ISO 4217, for every Money: EUR */
  currency: string
  /** Null when nobody is signed in. */
  viewer: Viewer | null
  /** Null when nothing was put in it yet. */
  cart: Cart | null
  /** The categories at the top. */
  categories: Category[]
  category: Category | null
  products: ProductPage | null
  product: Product | null
  suggestions: Suggestion[] | null
  /** FORBIDDEN for who is no admin. */
  admin: Admin | null
  /** The arguments of the fields. Not in an answer. */
  $?: { category: { slug: string }; products: { filter?: ProductFilter | null; sort?: ProductSort; first?: number; after?: string | null }; product: { slug: string }; suggestions: { text: string; first?: number } }
}

export interface Mutation {
  __typename: 'Mutation'
  signUp: SignedIn | null
  signIn: SignedIn | null
  signOut: boolean | null
  /** Adds to the line of the variant when there is one. */
  addToCart: Cart | null
  /** All of the changes or none. */
  changeCart: Cart | null
  applyVoucher: Cart | null
  /** Makes an order of the cart, empties the cart, and starts the payment. */
  checkout: Checkout | null
  /** Starts another payment for an order that is PENDING. */
  payOrder: Order | null
  /** Only while it is PENDING. */
  cancelOrder: Order | null
  /** One for each product, from who has bought it. */
  addReview: Review | null
  createProduct: Product | null
  updateProduct: Product | null
  /** Changes the variants that have an id and adds the others. Those that are not named stay. */
  saveVariants: Product | null
  removePhoto: Product | null
  /** All of the changes or none. It answers with the variants, in the order of the changes. */
  changeStock: Variant[] | null
  /** Only an order that is PAID. */
  shipOrder: Order | null
  /** The arguments of the fields. Not in an answer. */
  $?: { signUp: { input: SignUpInput }; signIn: { email: string; password: string }; addToCart: { variantId: string; quantity?: number }; changeCart: { changes: CartLineChange[] }; applyVoucher: { code: string }; checkout: { input: CheckoutInput }; payOrder: { id: string; paymentToken: string }; cancelOrder: { id: string }; addReview: { input: ReviewInput }; createProduct: { input: ProductInput }; updateProduct: { id: string; changes: ProductChanges }; saveVariants: { productId: string; variants: VariantInput[] }; removePhoto: { id: string }; changeStock: { changes: StockChange[] }; shipOrder: { id: string } }
}

export interface Subscription {
  __typename: 'Subscription'
  /**
   * The variants of a product as they are now: once at the start, and again each time the stock of one of
   * them has changed. So a client that connects again has missed nothing that still counts.
   */
  stockChanged: Variant[] | null
  /** The arguments of the fields. Not in an answer. */
  $?: { stockChanged: { productId: string } }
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
    Category: { parent: ['Category'], children: ['Category'], products: ['ProductPage', { filter: 'ProductFilter', sort: 'ProductSort!', first: 'Int!', after: 'String' }] },
    Product: { category: ['Category'], photo: ['Photo'], photos: ['Photo'], variants: ['Variant'], reviews: ['ReviewPage', { minRating: 'Int!', first: 'Int!', after: 'String' }], related: ['Product', { first: 'Int!' }] },
    Variant: { product: ['Product'], options: ['VariantOption'] },
    Review: { product: ['Product'], author: ['Reviewer'] },
    ProductPage: { items: ['Product'] },
    ReviewPage: { items: ['Review'] },
    Cart: { lines: ['CartLine'] },
    ProductLine: { variant: ['Variant'] },
    Order: { history: ['OrderEvent'], items: ['OrderItem'], address: ['Address'], payment: ['Payment'], customer: ['Customer'] },
    OrderItem: { options: ['VariantOption'], product: ['Product'] },
    OrderPage: { items: ['Order'] },
    Checkout: { order: ['Order'], payment: ['Payment'] },
    Viewer: { lastAddress: ['Address'], orders: ['OrderPage', { status: '[OrderStatus!]', first: 'Int!', after: 'String' }], order: ['Order', { id: 'ID!' }] },
    SignedIn: { viewer: ['Viewer'], cart: ['Cart'] },
    Admin: { products: ['ProductPage', { text: 'String', maxStock: 'Int', published: 'Boolean', first: 'Int!', after: 'String' }], product: ['Product', { id: 'ID!' }], orders: ['OrderPage', { status: '[OrderStatus!]', first: 'Int!', after: 'String' }], order: ['Order', { id: 'ID!' }] },
    Query: { viewer: ['Viewer'], cart: ['Cart'], categories: ['Category'], category: ['Category', { slug: 'String!' }], products: ['ProductPage', { filter: 'ProductFilter', sort: 'ProductSort!', first: 'Int!', after: 'String' }], product: ['Product', { slug: 'String!' }], suggestions: ['Suggestion', { text: 'String!', first: 'Int!' }], admin: ['Admin'] },
    Mutation: { signUp: ['SignedIn', { input: 'SignUpInput!' }], signIn: ['SignedIn', { email: 'String!', password: 'String!' }], addToCart: ['Cart', { variantId: 'ID!', quantity: 'Int!' }], changeCart: ['Cart', { changes: '[CartLineChange!]!' }], applyVoucher: ['Cart', { code: 'String!' }], checkout: ['Checkout', { input: 'CheckoutInput!' }], payOrder: ['Order', { id: 'ID!', paymentToken: 'String!' }], cancelOrder: ['Order', { id: 'ID!' }], addReview: ['Review', { input: 'ReviewInput!' }], createProduct: ['Product', { input: 'ProductInput!' }], updateProduct: ['Product', { id: 'ID!', changes: 'ProductChanges!' }], saveVariants: ['Product', { productId: 'ID!', variants: '[VariantInput!]!' }], removePhoto: ['Product', { id: 'ID!' }], changeStock: ['Variant', { changes: '[StockChange!]!' }], shipOrder: ['Order', { id: 'ID!' }] },
    Subscription: { stockChanged: ['Variant', { productId: 'ID!' }] },
  },
}
