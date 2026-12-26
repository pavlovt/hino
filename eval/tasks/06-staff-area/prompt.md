The API of a restaurant, with places for the staff.

`deps` is `{ users: Record<string, { name: string; roles: string[] }> }`: the users by their token. A caller sends `Authorization: Bearer <token>`.

| Route                   | Who                                | Answer                                                                                                  |
| ----------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /menu`             | everybody                          | `{ dishes: ['soup', 'pie'], welcome }`: `welcome` is the caller's name, or `null` without a valid token |
| `GET /orders`           | the signed-in                      | `{ orders: [1, 2], for: <the caller's name> }`                                                          |
| `DELETE /orders/:id`    | the role `manager`                 | `204`                                                                                                   |
| `GET /reports`          | the role `manager` or `accountant` | `{ sold: 2 }`                                                                                           |
| `GET /reports/salaries` | the role `accountant`              | `{ total: 5000 }`                                                                                       |

Without a valid token a route that is not for everybody is a `401`, and for a caller without the role a `403`. The app must not start when somebody later adds a route and forgets to say who may use it.
