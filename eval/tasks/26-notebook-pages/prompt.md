Notes of several users, in pages.

`deps` is `{ users: Record<string, string> }`: the names of the users by the token that they send as `Authorization: Bearer <token>`. Without a user every route is a `401`.

The database is PostgreSQL inside the process: PGlite (`@electric-sql/pglite`), in memory and new with every `build`, with Drizzle (`drizzle-orm`) in front of it. Make these tables when the app starts:

```sql
create table notes (
  id integer primary key generated always as identity,
  owner text not null,
  title text not null,
  text text not null,
  constraint notes_owner_title_unique unique (owner, title)
);
```

- `POST /notes` takes `{ title, text }`, both texts, the title not empty, and answers `201` with `{ id, title, text }`. A user has no two notes with one title: the second is a `409` with the detail `You have a note with this title`.
- `GET /notes` answers a page of the caller's notes, the newest first: `{ items, nextCursor }`. An item is `{ id, title }`. `?limit=` is the size of the page, a whole number from 1 to 50, by default 20. `?cursor=` is the `nextCursor` of the page before, and `nextCursor` is `null` on the last page. Notes that are added or deleted while somebody goes through the pages make no other note come twice or be left out. A cursor that is none is a `400`.
- `?q=` leaves only the notes whose title has that text in it, whatever the case. A `%` or `_` in it stands for itself.
- `GET /notes/:id` answers `{ id, title, text }`, `DELETE /notes/:id` answers `204`. A note of somebody else is a `404`, as one that does not exist: nobody is told that it is there.
