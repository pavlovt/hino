# Example: a helpdesk

Pages and live updates as a project of its own size. Customers write tickets, the staff answers, open
pages show it at once, and an AI agent can work on tickets with the rights of its person. The small
examples show one feature each. This one shows how they work together.

```powershell
npx tsx main.ts
```

That is all it needs: the database is PostgreSQL inside the process (PGlite), and files are in memory. It
prints a customer and a member of the staff with a new password, and serves `http://localhost:3000`. Sign in
as one here and as the other in a private window, and open the same ticket.

**On real servers**, set `DATABASE_URL`, `REDIS_URL` and `FILES_DIR`, apply the migrations first with
`pnpm exec drizzle-kit migrate`, and add people with `npx tsx tasks.ts add-user --staff sam@example.com Sam`.
`tasks.ts set-role sam@example.com customer` takes the rights back, also from pages that are open.

**In production**, set `NODE_ENV=production`: every check of the settings depends on it. The app then
listens on all addresses, and does not start without those three and these two:

| Variable      |                                                                                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_URL`  | the address in the browser, with `https://`. Forms and sockets of any other are refused                                                                                           |
| `TRUST_PROXY` | how many proxies are in front of the app, `0` for none. With a wrong `0` all people have the address of the proxy: one who tries passwords uses up the sign-in limit of everybody |

## The map

| File                              | What it is                                                                                          |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `app.ts`                          | the options of the app: controllers, plugins, the middleware for every request, what views can read |
| `main.ts`                         | starts it                                                                                           |
| `config.ts`                       | the environment, and what production cannot start without                                           |
| `adapters.ts`                     | memory or real servers, by the environment                                                          |
| `access.ts`                       | who may do what: the caller, and the one rule                                                       |
| `schema.ts`, `migrations/`        | the tables. The migrations are written by Drizzle Kit, never by hand                                |
| `database.ts`                     | the connection and the `Repository` base class                                                      |
| `messages.ts`                     | every text that people read, in English and German                                                  |
| `accounts/`                       | the sign-in, sessions of browsers and tokens of agents, passwords                                   |
| `tickets/`                        | the service, its pages, its JSON API with the tools, attachments, the job for stale tickets         |
| `live/`                           | the socket of a ticket, the feed of the staff, and what sends to them                               |
| `agents/`                         | a prompt for the MCP client                                                                         |
| `views/`                          | the pages, in BraceML. `Layout` and `News` are components                                           |
| `public/`, `assets.controller.ts` | the script and the style                                                                            |
| `commands.ts`, `tasks.ts`         | work from the command line                                                                          |
| `testing.ts`                      | the helpdesk for a test, with people, tickets and forms                                             |

`tickets/tickets.service.ts` has the rules and knows no request, no page and no socket. The pages, the JSON API
and the tools of the agent all call it, and all find their ticket through `TicketAccess`.

## One request through the app: a comment from the form

1. `formsOf()` in `app.ts` looks where the form was. One from a page of another site is a `403`.
2. `SignedIn` asks `accounts/authenticator.ts`, which finds the session of the cookie. Nobody is the sign-in
   page, with a `401`. `@Permission('ticket', 'comment')` asks the rule in `access.ts`.
3. The body limit and the schema check the text and the files. What is wrong is the page `error`, in the
   language of the browser.
4. `TicketPages.comment` asks `TicketAccess.find` for the ticket. Somebody else's is a `404`.
5. `TicketService.comment` stores the files, then writes the comment in a transaction that locks the ticket. If
   it is closed meanwhile, the files are removed again.
6. After the commit it emits `TicketChanged`. `live/live-updates.ts` hears it, sends the comment to the room
   of the ticket, and broadcasts an entry for the feed.
7. The browser gets a redirect to the ticket. The other side's page gets the comment over its socket, and
   `public/live.js` adds it as text.

An agent takes the same way: a call of `add_comment` at `/mcp` is a request to `POST /api/tickets/:id/comments`
with the agent's token, and goes on at step 2.

## How do I add a …

**A page.** A method with `@Get()`, `@Permission()` and `@Render('name')` in the `*.pages.ts` of its domain,
and `views/name.braceml`. Its texts go into `messages.ts`, in both languages, or it does not compile.

**A form.** `form method=post` in the view, and a `@Post()` with a `body` schema that ends with
`c.redirect(…, 303)`. The check for other sites is there already. With files, it needs
`enctype=multipart/form-data` and a `@BodyLimit()`.

**An action on a ticket, such as `assign`.** The action in `Can` in `access.ts`, which does not compile until `permits` says who may; a method in
`TicketService` that takes the lock; a route in the pages, in the API, or in both, that gets its ticket from
`TicketAccess.find(c, id, 'assign')`. The test in `app.test.ts` calls every `:id` route as a stranger, and
counts them, so it asks you to look.

**A tool for the agent.** `@Tool({ name, description })` on a route of `tickets/tickets.api.ts`. There is
nothing else to write: its schema and its permission are those of the route.

**A live event.** Its schema in `send` in `live/ticket.socket.ts`, the sending in `live/live-updates.ts`, and
a function with its name in `on` in `public/live.js`.

**A language.** A block in `messages.ts` and its zod locale in `app.ts`.

**A scheduled job.** A method with `@Cron(…, { lock: true })`, as in `tickets/stale.ts`, on a class that is in
`providers` in `app.ts`. It has no request, so it takes the language from the row of the user.

## Before you copy it

- **An agent has a token of its own**, which ends after 30 days or when its person says so, and cannot make
  another. It may do what its person may. If it should do less, `access.ts` knows it by `user.kind`.
- **What stands in a ticket was written by somebody else**, and an agent reads it. The prompt and the server's
  instructions say so, but no words stop every trick. A client that asks before `add_comment` and
  `close_ticket` does.
- **A right that is taken away ends what is open** only because `SessionService` says so: the guards of a
  socket or a stream run once. Whatever ends a session or changes a role belongs there.
- **Live messages may be lost**, and nothing depends on them. A page that connects is told what it should
  have, and shows a notice when it has something else. What must arrive, such as a mail, belongs in the
  outbox: see [shop](../shop/README.md).
- **The feed is in the memory of each instance.** With Redis every instance hears of every change, but
  numbers it by itself. A browser that comes back to another one loads the page
  again. [Streaming](../../docs/streaming.md) says how to keep the events in the database.
- **Attachments go back to be saved**, never to be opened as a page, and no virus scanner has seen them.
- **Accounts are the least that works.** For a registration or a forgotten password take
  [better-auth](../better-auth/README.md).

Not here, since it would be here only to be here: queues, mail, the outbox, a cache, idempotency keys,
webhooks, OpenAPI and the typed client ([shop](../shop/README.md) has them), locks, and traces.
