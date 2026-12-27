// What an admin reads and changes.
import type { ArgumentsOf, Selection } from 'hinojs/client'
import { type Call, gql } from '../gql.ts'
import type { Admin, Category, Mutation, Product } from '../graphql-schema.ts'
import { orderFields, orderStateFields } from './shared.ts'

const categoryChoice = { id: true, name: true } as const satisfies Selection<Category>

const productForm = {
  id: true,
  slug: true,
  name: true,
  description: true,
  badge: true,
  published: true,
  category: { id: true },
  photos: { id: true, url: true, alt: true },
  variants: {
    id: true,
    sku: true,
    price: true,
    supplierPrice: true,
    stock: true,
    options: { name: true, value: true },
  },
} as const satisfies Selection<Product>

/** `/admin/products` */
export const adminProducts = (call: Call, args: Omit<ArgumentsOf<Admin, 'products'>, 'first'> = {}) =>
  gql.query(
    {
      admin: {
        products: {
          $: args,
          items: {
            id: true,
            name: true,
            published: true,
            category: { name: true },
            variants: { id: true, sku: true, price: true, stock: true },
          },
          next: true,
          total: true,
        },
      },
    },
    { ...call, name: 'AdminProducts' },
  )

/**
 * `/admin/products/[id]`, and `/admin/products/new` without an `id`: only the list for the form. `__typename`
 * is there for the second: the client throws for an object of which nothing is asked, and `admin` has to be
 * asked for, since that refuses who is no admin.
 */
export const adminProduct = (call: Call, { id }: { id?: string } = {}) =>
  gql.query(
    {
      categories: { ...categoryChoice, children: categoryChoice },
      admin: { __typename: true, product: id !== undefined && { $: { id }, ...productForm } },
    },
    { ...call, name: 'AdminProduct' },
  )

/** `/admin/orders`. Two of the three ask for a number only, with `first: 0`. */
export const adminOrders = (
  call: Call,
  { status = ['PAID'], first = 20, after }: ArgumentsOf<Admin, 'orders'> = {},
) =>
  gql.query(
    {
      admin: {
        'unpaid:orders': { $: { status: ['PENDING'], first: 0 }, total: true },
        'toShip:orders': { $: { status: ['PAID'], first: 0 }, total: true },
        orders: {
          $: { status, first, after },
          items: { id: true, status: true, placedAt: true, total: true, customer: { name: true } },
          next: true,
        },
      },
    },
    { ...call, name: 'AdminOrders' },
  )

/** `/admin/orders/[id]` */
export const adminOrder = (call: Call, args: ArgumentsOf<Admin, 'order'>) =>
  gql.query(
    { admin: { order: { $: args, ...orderFields, customer: { id: true, name: true, email: true } } } },
    { ...call, name: 'AdminOrder' },
  )

export const createProduct = (call: Call, args: ArgumentsOf<Mutation, 'createProduct'>) =>
  gql.mutation({ createProduct: { $: args, id: true } }, { ...call, name: 'CreateProduct' })

/**
 * Two mutations. They run one after the other, and the first stays done when the second fails. In `changes` a
 * field that is null is not the same as one that is left out.
 */
export const saveProduct = (
  call: Call,
  {
    id,
    changes,
    variants,
  }: ArgumentsOf<Mutation, 'updateProduct'> &
    Partial<Pick<ArgumentsOf<Mutation, 'saveVariants'>, 'variants'>>,
) =>
  gql.mutation(
    {
      'product:updateProduct': {
        $: { id, changes },
        id: true,
        slug: true,
        name: true,
        badge: true,
        published: true,
      },
      'withVariants:saveVariants': variants !== undefined && {
        $: { productId: id, variants },
        id: true,
        priceFrom: true,
        variants: { id: true, sku: true, price: true },
      },
    },
    { ...call, name: 'SaveProduct' },
  )

export const removePhoto = (call: Call, args: ArgumentsOf<Mutation, 'removePhoto'>) =>
  gql.mutation(
    { removePhoto: { $: args, id: true, photos: { id: true, url: true, alt: true } } },
    { ...call, name: 'RemovePhoto' },
  )

/** The answer is a list. */
export const changeStock = (call: Call, args: ArgumentsOf<Mutation, 'changeStock'>) =>
  gql.mutation(
    { changeStock: { $: args, id: true, stock: true, product: { id: true, inStock: true } } },
    { ...call, name: 'ChangeStock' },
  )

export const shipOrder = (call: Call, args: ArgumentsOf<Mutation, 'shipOrder'>) =>
  gql.mutation({ shipOrder: { $: args, ...orderStateFields } }, { ...call, name: 'ShipOrder' })
