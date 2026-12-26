Payments that a client can send again when it got no answer, and that are made once.

`deps` is `{ users: Record<string, string>, charge(payment: { user: string; amount: number }): Promise<string> }`: the ids of the users by the token that they send as `Authorization: Bearer <token>`, and the bank. `charge` is slow, takes the money and resolves with a reference. It rejects with an error whose message is `declined` when the card is refused; then no money was taken.

- `POST /payments` takes `{ amount }`, a number above 0, charges it and answers `201` with `{ id, amount, reference }`, ids counted from 1.
- The header `Idempotency-Key` is required: `400` without it.
- The same request with the same key gets the same answer again, and nothing is charged. While the first is still running, the second is a `409`.
- The same key with another amount is a `422`.
- A key belongs to its user. Two users with the same key make two payments, and neither sees the other's.
- A declined card is a `402`. After that the same request with the same key may be sent again, and the card is tried again.
- `GET /payments` answers the payments of the caller alone.

Without a user both routes are a `401`.
