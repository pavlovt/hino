// Who is signed in. `SignIn` and `SignUp` answer with the two parts of `Layout` that they change.
import { graphql } from './graphql';
import { AddressFields } from './orders';

export const SignUp = graphql(`
  mutation SignUp($input: SignUpInput!) {
    signUp(input: $input) {
      viewer {
        id
        name
        role
      }
      cart {
        itemCount
      }
    }
  }
`);

export const SignIn = graphql(`
  mutation SignIn($email: String!, $password: String!) {
    signIn(email: $email, password: $password) {
      viewer {
        id
        name
        role
      }
      cart {
        itemCount
      }
    }
  }
`);

export const SignOut = graphql(`
  mutation SignOut {
    signOut
  }
`);

/** `/account` */
export const Account = graphql(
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
);
