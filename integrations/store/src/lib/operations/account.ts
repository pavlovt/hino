// Who is signed in, the account, and a customer's review.
import type { ArgumentsOf, Selection } from 'hinojs/client'
import { type Call, gql } from '../gql.ts'
import type { Mutation, SignedIn } from '../graphql-schema.ts'
import { addressFields } from './shared.ts'

const signedIn = {
  viewer: { id: true, name: true, role: true },
  cart: { itemCount: true },
} as const satisfies Selection<SignedIn>

export const signUp = (call: Call, args: ArgumentsOf<Mutation, 'signUp'>) =>
  gql.mutation({ signUp: { $: args, ...signedIn } }, { ...call, name: 'SignUp' })

export const signIn = (call: Call, args: ArgumentsOf<Mutation, 'signIn'>) =>
  gql.mutation({ signIn: { $: args, ...signedIn } }, { ...call, name: 'SignIn' })

export const signOut = (call: Call) => gql.mutation({ signOut: true }, { ...call, name: 'SignOut' })

/** `/account`: who is signed in. */
export const account = (call: Call) =>
  gql.query(
    { viewer: { name: true, email: true, role: true, lastAddress: addressFields } },
    { ...call, name: 'Account' },
  )

/** From the new review back to its product, whose average has changed. */
export const addReview = (call: Call, args: ArgumentsOf<Mutation, 'addReview'>) =>
  gql.mutation(
    {
      addReview: {
        $: args,
        id: true,
        rating: true,
        title: true,
        text: true,
        createdAt: true,
        product: { id: true, rating: true, reviewCount: true },
      },
    },
    { ...call, name: 'AddReview' },
  )
