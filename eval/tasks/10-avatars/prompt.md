Pictures of users, uploaded as a form and kept in memory.

- `POST /avatars` takes a `multipart/form-data` form with a field `name`, not empty, and a file `picture`: a PNG or a JPEG of at most 2 MiB (2,097,152 bytes). It answers `201` with `{ id, name, type, size }`: `type` is `image/png` or `image/jpeg`, `size` the bytes of the file. A form without the name or the picture, a file of another type and one that is too large are refused with `400` or `413`.
- What the browser says about a file is only a claim. The type is told by the first bytes of the content: `89 50 4E 47 0D 0A 1A 0A` for a PNG, `FF D8 FF` for a JPEG. A file with other content is a `400`, whatever its name and type say.
- `GET /avatars/:id` answers the bytes of the picture, with the type that the content has as `Content-Type`, and with `X-Content-Type-Options: nosniff`. `404` when there is none.
