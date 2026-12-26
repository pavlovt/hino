An API that converts money, with the rates of somebody else.

`deps` is `{ rate(currency: string): Promise<number | null> }`: how much one euro is worth in that currency, `null` for a currency that is not known. It is slow and sometimes fails, and it is all you know of the source of the rates.

- `GET /convert?amount=10&to=USD` answers `{ amount, to, result }`, where `result` is `amount` times the rate, rounded to two decimals. `amount` is a number above 0 and `to` three capital letters, else `400`. A currency that is not known is a `404`. When `rate` fails, the answer is `503`, and nothing of the failure's message is in it.
- `POST /quotes` takes `{ amount, to }`, converts in the same way, keeps the quote and answers `201` with `{ id, amount, to, result }`, ids counted from 1. `GET /quotes/:id` answers it again, with the result it had then.
- `GET /stats` answers `{ conversions }`: how many conversions succeeded, those of both routes together.

Write the conversion once, in a service that both controllers are given, and the source of the rates as something that a test can replace.
