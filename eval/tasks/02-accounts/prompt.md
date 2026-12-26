Accounts, kept in memory. What is stored of a password is a hash (`node:crypto` has `scrypt`), and nobody may ever see it.

- `POST /accounts` takes `{ email, name, password }`: `email` an email address, `name` not empty, `password` of at least 8 characters. It answers `201` with the account: `{ id, email, name }`, ids counted from 1.
- `GET /accounts` answers all accounts, `GET /accounts/:id` one, or `404`.
- `PATCH /accounts/:id` takes `name`, `password` or both, with the same rules, and answers the account.
- `POST /accounts/:id/check` takes `{ password }` and answers `200` with `{ ok }`: whether it is the password of the account.

An account in an answer has these three fields and no other.
