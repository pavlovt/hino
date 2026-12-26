A small API for a bookshelf, kept in memory.

- `POST /books` takes `{ title, year, tags }`: `title` is text of 1 to 100 characters, `year` a whole number, `tags` a list of texts that may be left out and is then empty. It answers `201` with `{ id, title, year, tags }`. Ids are numbers, counted from 1.
- `GET /books` answers the books in the order they were added. `?tag=` leaves only those with that tag. `?limit=` is a whole number from 1 to 50, by default 10: the most books to answer.
- `GET /books/:id` answers one book, `404` when there is none.
- `DELETE /books/:id` answers `204` without a body, `404` when there is none.

A request with something invalid in it (the body, the query, an id that is not a whole number) is a `400`. Its body has a list `errors` with an entry for every problem, not only the first, and each entry names the field in `path`.
