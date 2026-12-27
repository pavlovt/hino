// Who is signed in, the account, and a customer's review.
import type { VariablesOf } from 'gql.tada'
import { type Call, gql } from '../gql.ts'
import { graphql } from '../graphql.ts'
import { AddressFields } from './shared.ts'

const ViewerFields = graphql(`
  fragment ViewerFields on Viewer {
    id
    name
    role
  }
`)

const SignUp = graphql(
  `
    mutation SignUp($input: SignUpInput!) {
      signUp(input: $input) {
        viewer {
          ...ViewerFields
        }
        cart {
          itemCount
        }
      }
    }
  `,
  [ViewerFields],
)

export const signUp = (call: Call, args: VariablesOf<typeof SignUp>) =>
  gql.send(SignUp, args, call)

const SignIn = graphql(
  `
    mutation SignIn($email: String!, $password: String!) {
      signIn(email: $email, password: $password) {
        viewer {
          ...ViewerFields
        }
        cart {
          itemCount
        }
      }
    }
  `,
  [ViewerFields],
)

export const signIn = (call: Call, args: VariablesOf<typeof SignIn>) =>
  gql.send(SignIn, args, call)

const SignOut = graphql(`
  mutation SignOut {
    signOut
  }
`)

export const signOut = (call: Call) => gql.send(SignOut, {}, call)

const Account = graphql(
  `
    query Account {
      viewer {
        name
        email
        role
        lastAddress {
          ...AddressFields
        }
      }
    }
  `,
  [AddressFields],
)

/** `/account`: who is signed in. */
export const account = (call: Call) => gql.send(Account, {}, call)

const AddReview = graphql(`
  mutation AddReview($input: ReviewInput!) {
    addReview(input: $input) {
      id
      rating
      title
      text
      createdAt
      product {
        id
        rating
        reviewCount
      }
    }
  }
`)

/** From the new review back to its product, whose average has changed. */
export const addReview = (call: Call, args: VariablesOf<typeof AddReview>) =>
  gql.send(AddReview, args, call)
