Documents that several people write at the same time.

`deps` is `{ users: Record<string, string> }`: the names of the users by the token that they send as `Authorization: Bearer <token>`. Without a user every route is a `401`. Keep the documents in memory.

A document has an owner, the user who made it, and people it is shared with, each as `reader` or `writer`. Only these can tell that it exists: for everybody else every route of the document is a `404`. Who may read it but not do what they ask for gets a `403`.

- `POST /documents` takes `{ title, text }`, the title not empty, and answers `201` with the document: `{ id, title, text, version, owner }`, where ids are counted from 1, `version` is 1 and `owner` is the name.
- `GET /documents/:id` answers it to the owner, a reader or a writer, with a header `ETag` that holds the version: `"1"`.
- `PUT /documents/:id` takes `{ title, text }` from the owner or a writer, and answers the document with its version one higher. The header `If-Match` has to hold the version that the change was made from, as the `ETag` had it. Without the header the answer is `428`. With another version than the present one it is `412`, and nothing is changed: nobody writes over what they have not seen.
- `PUT /documents/:id/people/:name` takes `{ role }`, `reader` or `writer`, from the owner alone, and answers `204`. It shares the document or changes the role.
- `DELETE /documents/:id/people/:name` takes the access away, by the owner alone. It answers `204`, also when there was none.
- `GET /documents/:id/changes` is a stream of server-sent events for whoever may read the document. For each change that is made while it is open it sends the event `changed` with the data `{ version, by }`: the new version and who made it. When the access of a user is taken away, their open streams of that document get nothing more and end at once.
