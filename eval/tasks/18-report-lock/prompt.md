Work that only one may do at a time.

`deps` is:

- `render(month: string): Promise<string>`: makes a report. It takes long and costs money.
- `read(counter: string): Promise<number>` and `write(counter: string, value: number): Promise<void>`: a store of numbers that can do nothing else. A counter that was never written is 0.

The routes:

- `POST /reports/:month` renders the report of a month (`2026-01`; anything that is not a month in this form, such as `2026-13`, is a `400`) and answers `201` with `{ month, report }`. While the report of that month is being rendered for somebody, another request for it is a `409` at once, and `render` is not called for it. Different months do not get in each other's way. When `render` fails the answer is a `500`, and the next request may try again.
- `POST /counters/:name/increments` takes `{ by }`, a whole number above 0, adds it to the counter and answers `201` with `{ value }`. Requests at the same moment wait for each other, up to 5 seconds, and none of them is lost.
- `GET /counters/:name` answers `{ value }`.
