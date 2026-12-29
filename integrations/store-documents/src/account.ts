// Who is signed in. `SignIn` and `SignUp` answer with the two parts of `Layout` that they change.
import { graphql } from './graphql';
import { AddressFields } from './orders';
import { ViewerFields } from './viewer';

export const SignUp = graphql(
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
);

export const SignIn = graphql(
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
);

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
        ...ViewerFields
        email
        lastAddress {
          ...AddressFields
        }
      }
    }
  `,
  [AddressFields, ViewerFields],
);
