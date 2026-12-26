Receipts that are sent by a job after the request was answered.

`deps` is `{ deliver(receipt: { order: string; email: string; attempt: number }): Promise<string> }`. It is slow. It resolves with `sent`, or with `blocked` when the address will never take a mail, and it rejects when something went wrong that may be over soon. `attempt` counts from 1.

- `POST /receipts` takes `{ order, email }`, a text that is not empty and an email address. It stores a job, answers `202` with `{ queued: true }`, and does not wait for `deliver`.
- The job calls `deliver`. When that rejects it is tried again, 4 times in all, 20 milliseconds after the first failure and each time after twice as long. `blocked` is final at once, and the receipt is given up.
- Up to 3 receipts are delivered at the same time, not more.
- `GET /receipts/failed` answers the receipts that were given up, as a list of `{ order, attempts }`: `attempts` is how often each was tried.
- When the app is closed, a delivery that is running is waited for.

An address is in no log line.
