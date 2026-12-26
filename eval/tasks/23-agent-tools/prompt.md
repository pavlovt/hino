The orders of a shop, for people over HTTP and for AI agents over the Model Context Protocol (MCP).

`deps` is `{ users: Record<string, { id: number; support: boolean }>, orders: Order[] }`: the users by the token that they, or an agent in their name, send as `Authorization: Bearer <token>`. `Order` is `{ id: number, owner: number, item: string, refunded: boolean, margin: number }`; `owner` is the id of a user. Keep the orders in memory.

| Route                       | Tool           | What it does                                                                                                                          |
| --------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /orders?refunded=true` | `find_orders`  | the caller's own orders, those of everybody for the support. `refunded`, `true` or `false`, may be left out and then all are answered |
| `GET /orders/:id`           | `get_order`    | one order; `404` for one that does not exist and for one that the caller may not see                                                  |
| `POST /orders/:id/refund`   | `refund_order` | for the support alone (`403`). Takes `{ reason }`, not empty, and answers `200` with the order, which is then refunded                |
| `DELETE /orders/:id`        | none           | for the support alone. `204`                                                                                                          |

An order is answered as `{ id, item, refunded }`. The `margin` is a secret of the shop, for agents as well.

The MCP endpoint is `/mcp`, with the streamable HTTP transport; the server's name is `shop` and its version `1.0.0`. A tool has the route's parameters, query and body as one object of arguments. It has a description, and so has the argument `reason`. The rules are the same on both ways: without a user every route is a `401`, and a tool call is a result marked as an error, with the status in its text.
