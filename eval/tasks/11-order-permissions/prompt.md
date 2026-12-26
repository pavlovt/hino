Orders, and who may do what with them.

`deps` is `{ users: Record<string, User>, orders: Order[] }`. The users are found by their token, which a caller sends as `Authorization: Bearer <token>`. `User` is `{ id: number, role: 'customer' | 'support' | 'admin' }`, `Order` is `{ id: number, owner: number, note: string, status: 'open' | 'cancelled' }`, where `owner` is the id of a user. Keep the orders in memory.

|                 | customer  | support | admin |
| --------------- | --------- | ------- | ----- |
| read            | their own | all     | all   |
| change the note | their own | none    | all   |
| cancel          | none      | none    | all   |

- `GET /orders` answers the orders that the caller may read, in their order.
- `GET /orders/:id` answers one order.
- `PATCH /orders/:id` takes `{ note }`, a text, and answers the order. Nothing else of an order can be changed with it.
- `POST /orders/:id/cancel` answers `200` with the order, whose status is then `cancelled`.

Without a token that is known every route is a `401`. An order that the caller may not read, change or cancel is a `403`, and one that does not exist a `404`. Who may cancel no order at all gets the `403` also for one that does not exist.
