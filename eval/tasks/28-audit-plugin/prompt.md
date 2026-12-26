A feature that several apps of a company will use: an audit log, written as a plugin of the framework, and a small app that uses it.

`deps` is `{ users: Record<string, string>, store(entries: object[]): Promise<void> }`: the names of the users by the token that they send as `Authorization: Bearer <token>`, and where the entries go. Without a user every route is a `401`.

A route is audited when its method has a decorator of the plugin with the name of an action, such as `@Audited('user.create')`. For each request to such a route the plugin makes one entry:

`{ action, user, status, body }`: the action, the name of the caller or `null` when there is none, the status of the answer, and the JSON body of the request, not of the answer: `null` when the request had none or the status is 400 or above. In the body the value of every field named `password` or `token`, however deep and also in lists, is replaced by `[hidden]`.

- Refused requests make an entry too: those without a user, those that are not valid, and those whose handler fails.
- Entries are stored in the order in which the requests ended, in batches: `store` is called when 10 entries are waiting, and 200 milliseconds after the first one that waits, whichever comes first. When the app is closed, what still waits is stored before `close` ends.
- An answer never waits for `store`. When it rejects, the entries are not lost: they come first in the next call. The failure is in the log, without the entries.

The app:

- `POST /users` takes `{ name, password, devices }` (`devices` a list of `{ label, token }`, by default empty), answers `201` with `{ id, name }`, ids counted from 1, and is audited as `user.create`.
- `DELETE /users/:id` answers `204` or `404`, audited as `user.delete`.
- `GET /users` answers `[{ id, name }]` and is not audited.
