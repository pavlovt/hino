# Example: sign-in with better-auth

A small project: accounts, a user's own notes and an admin area.
[better-auth](https://www.better-auth.com) keeps the users, passwords and sessions and
serves the sign-in routes. Hino's guards decide who reaches a handler. The database is
PostgreSQL through Drizzle, shared by both.

`betterAuthPlugin()` of `hinojs/better-auth` joins the two: it serves better-auth's routes and
reads the session for the guards `SignedIn` and `RolesGuard` of `hinojs/auth`. The guide is
[docs/better-auth.md](../../docs/better-auth.md).

| File                | What it is                                                                       |
| ------------------- | -------------------------------------------------------------------------------- |
| `auth.ts`           | better-auth's configuration, as a function of the database                       |
| `auth.config.ts`    | for better-auth's CLI only                                                       |
| `auth-schema.ts`    | better-auth's four tables, written by `auth generate`, never edited by hand      |
| `schema.ts`         | the application's own table, and the relations of all of them                    |
| `drizzle.config.ts` | for Drizzle Kit only                                                             |
| `migrations/`       | written by `drizzle-kit generate`, committed, never edited by hand               |
| `config.ts`         | the environment variables, checked at boot                                       |
| `database.ts`       | the `Database` provider and the `Repository` base class                          |
| `session.ts`        | the session and the instance, with the types of this application's better-auth   |
| `notes.ts`          | a service and a controller: the notes of the signed-in user                      |
| `admin.ts`          | routes for admins, which call better-auth's own endpoints                        |
| `app.ts`            | the account routes, and the application's options with the plugin                |
| `app.test.ts`       | the same app on PGlite, PostgreSQL in memory, signing up and in as a client does |
| `main.ts`           | starts the app                                                                   |

## The routes

| Route                          | Who              | From                   |
| ------------------------------ | ---------------- | ---------------------- |
| `POST /api/auth/sign-up/email` | anyone           | better-auth            |
| `POST /api/auth/sign-in/email` | anyone           | better-auth            |
| `POST /api/auth/sign-out`      | anyone           | better-auth            |
| `GET /status`                  | anyone           | `app.ts`, `@Public()`  |
| `GET /me`                      | signed in        | `app.ts`               |
| `GET /notes`, `POST /notes`    | signed in        | `notes.ts`             |
| `DELETE /notes/:id`            | the note's owner | `notes.ts`             |
| `GET /admin/users`             | role `admin`     | `admin.ts`, `@Roles()` |
| `POST /admin/users/:id/ban`    | role `admin`     | `admin.ts`, `@Roles()` |

better-auth has more routes under `/api/auth` than the three above.

## Run it

The tests need no database:

```powershell
pnpm exec vitest run examples/better-auth
```

To run the app, give it a database and apply the migrations. Drizzle Kit is run from this
folder:

```powershell
$env:DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/hino_example'
$env:BETTER_AUTH_SECRET = 'at-least-32-characters-of-your-own-secret'
$env:BETTER_AUTH_URL = 'http://localhost:3000'
pnpm exec drizzle-kit migrate
npx tsx main.ts
```

A new user has the role `user`. Make the first admin in the database:

```sql
update "user" set role = 'admin' where email = 'you@example.com';
```

## When you change better-auth's plugins

A plugin can add columns and tables. Write them again, then the migration:

```powershell
npx auth@latest generate --config auth.config.ts --output auth-schema.ts -y
pnpm exec drizzle-kit generate --name=what_changed
```

## What to know before you copy it

- **The adapter.** With Drizzle 1.0, import `drizzleAdapter` from
  `@better-auth/drizzle-adapter/relations-v2`. It is a package of its own beside
  `better-auth`. It reads the tables from the database's `relations`, and with `joins` it
  reads a session and its user in one query.
- **The session is read in a guard, not in middleware.** A public route, the health endpoint
  and a `404` cost no query. A public route that wants the session asks for it:
  `GET /status` does.
- **The cookie that better-auth renews must reach the response.** The plugin passes it on.
  A test changes a session so that it is due, and checks the header.
- **In a test that is not about sign-in, `signedInAs()` of `hinojs/auth` is the session**, and
  nobody signs up. The last test does that.
- **better-auth's routes are not in `app.routes()`**, so `requireGuards` does not look at
  them and they are not in an OpenAPI document. Their errors are better-auth's JSON, not
  problem+json.
- **A request from another origin is refused by better-auth.** For a browser on another
  origin, add `cors()` to the app with `credentials: true` and that origin, and name the
  same origin in better-auth's `trustedOrigins`.
- **better-auth's rate limit is on only when `NODE_ENV` is `production`**, and it counts in
  memory, for one instance. With several instances give it a `rateLimit.storage`.

This example was written and tested with better-auth 1.7.31 and the release candidate of
Drizzle 1.0 (`drizzle-orm@rc`, `drizzle-kit@rc`).
