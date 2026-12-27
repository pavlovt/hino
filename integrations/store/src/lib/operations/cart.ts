// The cart, and putting something in it.
import type { ArgumentsOf, Selection } from 'hinojs/client'
import { type Call, gql } from '../gql.ts'
import type { Cart, Mutation } from '../graphql-schema.ts'

const cartTotals = { itemCount: true, subtotal: true, total: true } as const satisfies Selection<Cart>

/** `/cart` */
export const cartDetails = (call: Call) =>
  gql.query(
    {
      cart: {
        ...cartTotals,
        lines: {
          __typename: true,
          id: true,
          total: true,
          $on: {
            ProductLine: {
              quantity: true,
              unitPrice: true,
              problem: true,
              variant: {
                id: true,
                stock: true,
                options: { name: true, value: true },
                product: { slug: true, name: true, photo: { url: true, alt: true } },
              },
            },
            VoucherLine: { code: true, label: true },
          },
        },
      },
    },
    { ...call, name: 'CartDetails' },
  )

export const addToCart = (call: Call, args: ArgumentsOf<Mutation, 'addToCart'>) =>
  gql.mutation(
    {
      addToCart: { $: args, ...cartTotals, lines: { $on: { ProductLine: { id: true, quantity: true } } } },
    },
    { ...call, name: 'AddToCart' },
  )

/** Every quantity of the form, or 0 for a line that is removed. */
export const changeCart = (call: Call, args: ArgumentsOf<Mutation, 'changeCart'>) =>
  gql.mutation(
    {
      changeCart: {
        $: args,
        ...cartTotals,
        lines: {
          __typename: true,
          id: true,
          total: true,
          $on: { ProductLine: { quantity: true, problem: true } },
        },
      },
    },
    { ...call, name: 'ChangeCart' },
  )

export const applyVoucher = (call: Call, args: ArgumentsOf<Mutation, 'applyVoucher'>) =>
  gql.mutation(
    {
      applyVoucher: {
        $: args,
        ...cartTotals,
        lines: {
          __typename: true,
          $on: { VoucherLine: { id: true, code: true, label: true, total: true } },
        },
      },
    },
    { ...call, name: 'ApplyVoucher' },
  )
