Limits on how often a client may ask.

`deps` is `{ users: Record<string, string>, passwords: Record<string, string> }`: the names of the users by their token, which they send as `Authorization: Bearer <token>`, and the password of each name.

The app always stands behind one proxy, which adds the address of its caller at the end of `X-Forwarded-For`. What a client itself has written into that header stands in front of it and is not to be believed.

- `POST /sign-in` takes `{ name, password }` and answers `200` with `{ ok: true }`, or `401`. From one address 5 requests in a minute are allowed, right or wrong ones together, for whichever names.
- `GET /notes` is for users (`401`) and answers `{ of: <the caller's name> }`. Each user may ask 10 times in a minute, from however many addresses, and users who share an address do not use up each other's requests.
- `GET /status` answers `{ ok: true }` for everybody, as often as they like.

A request over a limit is a `429` with a `Retry-After` header, the seconds until it makes sense to come back. A password is in no log line.
