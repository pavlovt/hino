// What the operations of several files ask for: the named fragments of the GraphQL text.
import type { Selection } from 'hinojs/client'
import type { Address, Order } from '../graphql-schema.ts'

export const addressFields = {
  name: true,
  street: true,
  extra: true,
  postcode: true,
  city: true,
  country: true,
} as const satisfies Selection<Address>

export const orderFields = {
  id: true,
  status: true,
  placedAt: true,
  note: true,
  discount: true,
  total: true,
  history: { status: true, at: true },
  payment: { id: true, status: true, amount: true },
  address: addressFields,
  items: {
    id: true,
    name: true,
    quantity: true,
    unitPrice: true,
    total: true,
    options: { name: true, value: true },
    product: { slug: true, photo: { url: true, alt: true } },
  },
} as const satisfies Selection<Order>

export const orderStateFields = {
  id: true,
  status: true,
  history: { status: true, at: true },
} as const satisfies Selection<Order>
