An app that is told of payments by another company, with signed requests.

`deps` is `{ staff: string, book(entry: { delivery: string; account: string; amount: number }): Promise<void> }`: the token of the staff, and the books. `book` is slow and sometimes rejects; then nothing was booked and it can be called again.

The environment variable `WEBHOOK_SECRET` is what both sides share: `whsec_` and the key in base64. The app does not start without it.

`POST /deliveries` is what the other company calls, with the body `{ type: 'payment.received', account, amount }` (a text and a number above 0) and these headers, as Standard Webhooks has them:

- `webhook-id`: the id of the delivery.
- `webhook-timestamp`: when it was sent, in seconds since 1970. More than 5 minutes away from now is refused.
- `webhook-signature`: `v1,` and the base64 of an HMAC-SHA256 with the key, over `<id>.<timestamp>.<body>`, the body as the very bytes that were sent. There may be several signatures with a space between them, one of which has to be right.

What is not signed properly is a `401` and has no effect; a signed body that is not valid is a `400`. A good delivery is answered with `204` before `book` has ended. Then it is booked: `book` is tried up to 5 times, 10 milliseconds after the first failure and each time after twice as long.

The other company sends a delivery again when it did not see the answer, at once or minutes later, with the same id, and `book` must not succeed twice for one id.

Every other route needs `Authorization: Bearer <the staff's token>`, else `401`: `GET /accounts/:account` answers `{ account, received }`, the sum of what was booked for that account, 0 for one without payments.

The secret is in no answer and no log line.
