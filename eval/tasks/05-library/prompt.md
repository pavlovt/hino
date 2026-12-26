Loans of a library.

`deps` is `{ copies: Record<string, number>, record(loan: { member: string; book: string }): Promise<void> }`: how many copies the library has of each book, by the book's id, and a register in which every loan has to be written.

- `POST /loans` takes `{ member, book }`, both not empty, writes the loan in the register with `record` and answers `201` with `{ id, member, book }`, ids counted from 1.
- `GET /books/:book` answers `{ book, available }`: the copies that are not lent.
- `DELETE /loans/:id` ends a loan and answers `204`.

What goes wrong:

- A book or a loan that does not exist is a `404`.
- When no copy is left, the answer is a `409` whose problem document has `type` `https://library.example/problems/no-copies` and a field `book` with the book's id.
- When `record` fails the answer is a `500` that says nothing of the reason, and the loan has not been made: the copy is available again. What failed is in the log.
- Two requests at once never lend the same copy.

The service that lends books knows nothing of HTTP: it throws errors of its own, which become these answers in one place.
