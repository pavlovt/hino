Two collections with the same routes: `/cats` and `/plants`. Write what they share once, in a base class.

`deps` is `{ users: Record<string, { name: string; keeper: boolean }> }`, the users by the token that they send as `Authorization: Bearer <token>`.

For both collections:

- `GET /<collection>` answers all entries.
- `POST /<collection>` takes `{ name }`, not empty, and answers `201` with the entry, `{ id, name, addedBy }`: ids counted from 1 in each collection, `addedBy` the name of the caller.
- `DELETE /<collection>/:id` is for keepers and answers `204`, or `404` when there is no such entry.

What differs:

- The cats are answered sorted by name, the plants in the order they were added.
- `POST /plants/:id/water` is there for plants alone, for keepers, and answers `200` with `{ id, watered }`: how often the plant was watered.
- `GET /plants/season` is open for everybody and answers `{ season: 'spring' }`.

Every other route needs a user: `401` without one, `403` for one who is no keeper where a keeper is asked for. That holds for the routes that a collection adds or replaces as well.
