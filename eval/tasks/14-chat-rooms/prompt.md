A chat with rooms over WebSockets.

`deps` is `{ users: Record<string, { name: string; moderator: boolean }>, rooms: Record<string, string[]> }`: the users by the token that they send as `Authorization: Bearer <token>`, also with the request that opens a socket, and the names of the members of each room. A message is one text frame of JSON in both directions, `{ "event": ..., "data": ... }`.

`GET /rooms/:room` opens a socket to a room:

- Refused before it opens: without a user (`401`), to a room that does not exist (`404`), and for a user who is not a member (`403`).
- When somebody comes, the others in the room get `joined` with `{ name }`. When somebody's socket ends, they get `left` with `{ name }`.
- A client sends `say` with `{ text }`: 1 to 200 characters after the spaces around it are removed. Everybody in the room, the sender included, gets `said` with `{ from, text }`, where `from` is the name of the user and never what a client claims.
- A message that is not valid reaches nobody. Its sender gets the event `error`, whose data has `status` `400`, and the socket stays open.

And two ordinary routes, both for users only:

- `POST /rooms/:room/notices` takes `{ text }`, with the same rule, for moderators only (`403`). Everybody in that room gets `said` with `from` `system`. It answers `204`, and `404` for a room that does not exist.
- `POST /sign-out` answers `204`, and every open socket of the caller is closed. The token stays valid.
