# Tasks from the command line

A seed, a backfill or a one-off repair needs your services, and no server. `hinojs/tasks` boots
the app without `listen()`, runs your function and closes the app.

A service of the app, which the code below uses:

```ts
import { Injectable } from 'hinojs'

@Injectable()
export class Users {
  async add(email: string): Promise<void> {}
  async withoutSlug(): Promise<{ id: number }[]> {
    return []
  }
  async addSlug(user: { id: number }): Promise<void> {}
}
```

```ts
import { inject } from 'hinojs'
import { runTask } from 'hinojs/tasks'
import { options } from './app.js'

await runTask(options, async ({ signal }) => {
  const users = inject(Users)
  for (const user of await users.withoutSlug()) {
    signal.throwIfAborted()
    await users.addSlug(user)
  }
})
```

Give it the app's **options**, not an app: keep them in a module that does not start anything,
as the starter does in `app.ts`. `inject()` works in the function until its first `await`, as in
a factory. `app.get(Users)` works everywhere: the context is `{ app, signal }`.

## Named commands

```ts
import { inject } from 'hinojs'
import { command, consoleCommand, runCommands } from 'hinojs/tasks'
import { z } from 'zod'
import { options } from './app.js'

await runCommands(options, {
  seed: command({
    description: 'Adds users to try the app with',
    options: { count: { type: 'string' }, dry: { type: 'boolean' } },
    positionals: ['domain'],
    args: z.object({
      count: z.coerce.number().int().positive().default(3),
      dry: z.boolean().default(false),
      domain: z.string().default('example.com'),
    }),
    async run({ count, dry, domain }) {
      const users = inject(Users)
      for (let n = 1; n <= count; n++) {
        if (!dry) await users.add(`user${n}@${domain}`)
      }
    },
  }),
  console: consoleCommand,
})
```

```bash
npx tsx src/task.ts seed --count 5 example.org
npx tsx src/task.ts seed --help
```

`node` alone does not take decorators: run TypeScript with `tsx`, or build and run
`node dist/task.js`.

In a project the script is `"task": "tsx src/task.ts"`. **npm takes flags for itself**, so the
arguments go after `--`: `npm run task -- hello --name Ada`. Without it `--name` never reaches the
command. pnpm passes them on: `pnpm task hello --name Ada`. A `--` right before the command's name
is skipped.

### Deployments and cron

Run the built file, `node dist/task.js backfill`, not a package script. Under `npm run`, a SIGTERM
ends npm at once and the task can go on as an orphan, with nobody to wait for it or to read its
exit code.

### Arguments

| In the definition | On the command line | In `run` |
| --- | --- | --- |
| `count: { type: 'string' }` | `--count 5`, `--count=5` | `count: '5'` |
| `dry: { type: 'boolean' }` | `--dry`, `--no-dry` | `dry: true`, `dry: false` |
| `tag: { type: 'string', multiple: true }` | `--tag a --tag b` | `tag: ['a', 'b']` |
| `positionals: ['domain']` | `example.org` | `domain: 'example.org'` |
| `positionals: ['files...']` (last) | `a b c` | `files: ['a', 'b', 'c']` |

`options` is what Node's `util.parseArgs` takes (`type`, `multiple`, `short`). `args` is a
[Standard Schema](validation.md) of one object with all of them by name: **the same names on both
sides**. `'dry-run'` in `options` is `'dry-run'` in the schema, not `dryRun`. What was not given is
absent, so defaults and required fields are the schema's. Values are strings: use
`z.coerce.number()` for a number. Without `args`, `run` gets the strings and booleans as they are.

An unknown command or option, one argument too many, an option given twice and a value that the
schema refuses end with exit code 1 and the usage, **before the app boots**. `--help` and `-h`
do not boot it either; both names are taken.

The names are checked twice. TypeScript refuses `args` whose input keys are not the declared names.
At run time, an argument that was given and that the schema never read is an error before `run`, so
a `--dry-run` is never dropped in silence. Neither sees these, so check them yourself:

- a schema that reads keys it does not use: `z.looseObject()`, `z.record()`, a `preprocess` that
  copies the object, or a union in which the branch that wins lacks a name that another one has.
  `run` then gets the schema's output, which may hold the name you did not expect;
- a schema or a list of options that is not typed in detail (`any`, `Record<string, CommandOption>`).

## What does not start

A task is a Node process. For an app on Cloudflare Workers, run it with Node too: see [Cloudflare Workers](cloudflare.md#every-module).

A task runs beside the app in production, so the app is made with `serve: false`: no plugin's
`start` is called.

| | In a task |
| --- | --- |
| Consumers (`@Consume`) | take no job |
| `@Cron`, `@Interval`, `@Timeout` | do not run |
| `queues.add()` | works; **await it**, for closing does not wait for an add that is still on its way. With `memoryQueue()` the job is lost when the task ends, and a warning says so: use an adapter that the server shares, such as `bullmq()` |
| `bus.emit()` | the listeners run **in the task**, and closing waits for them |
| `bus.broadcast()` | runs them here and is published to the other instances; nothing is received |
| `outbox.add()`, `emit`, `broadcast` | written with the transaction; the serving app sends them. `flush()` sends from the task |
| Warnings about in-memory stores | not written |
| The in-memory cache | does not hear what other processes invalidate |

A task does not subscribe to the [events transport](events.md), so with `memoryStore()` an entry
that the task has cached stays until its lifetime ends, whatever the server deletes meanwhile. In a
long task read what must be current from the database, or use a shared store (`redisStore`). What
the task deletes is still announced to the others.

The rest of the boot is the same: providers, `onApplicationBootstrap()`, config checks. Where your
own bootstrap hook starts a consumer, ask `app.serving`. A plugin of your own starts timers and
consumers in `start`, not in `setup` ([Plugins](plugins.md)). The other side of it: a plugin that
opens a connection in `start` has none in a task. A connection that work in a task needs is opened
in `setup`, or when it is first used. Without `runTask`, say it yourself:
`createApp({ ...options, serve: false })`. `listen()` refuses such an app.

## How it ends

- The exit code is 0, or 1 when the boot or the task failed. It is set as `process.exitCode`:
  nothing is cut off.
- The app is closed when the task returns or throws, with `onApplicationShutdown()`. A task may
  call `app.close()` itself. When a shutdown hook or a plugin's `stop` fails, the app goes on
  closing and the exit code is 1.
- SIGINT and SIGTERM abort `signal`. The task decides how to stop; the app is closed when it
  returns, and the exit code is 130 or 143. A second signal ends the process at once.
- When the process is still running 5 seconds after the app has closed, such as for a connection
  that no hook closes, a line says so and names what is open. The process goes on. Code of your own
  after `await runTask()` is a reason too; another task that starts ends the watch.
- A task that waits for a promise which nothing can settle ends with 1 and says that.

## Logs

The default logger of a task writes every line to stderr, so `task.ts export > users.csv` has
only what you print. A `logger` of your own in the options is used as it is; `new ConsoleLogger()`
writes `info` to stdout.

With [`otel()`](opentelemetry.md) a task is a span, `task seed`. Start the SDK as for the server,
and shut it down so the spans are sent.

## A console

`consoleCommand` is a command like your own:

```bash
npx tsx src/task.ts console
```

```text
hino> await Users.count()
3
hino> const { Users: UsersClass } = await import('./src/users.js')
hino> get(UsersClass) === Users
true
```

It has `app`, `get(Token)`, `logger` and every singleton under the name of its class (`Users` is
the instance; `get` takes the class). Two classes of one name, and a class named like a global, are
left out, and the console says which.
A request-scoped provider has no request here, and asking for one is an error that says so.
History is kept in `~/.hino_console_history`, never in the project. It keeps what you typed,
passwords and tokens too: delete the file if you typed one. Only you can read it, and with
`NODE_REPL_HISTORY=""` in the environment none is kept. No port is opened. It is for
a person: piped input does not wait for an `await`, so write a command for a script.

## Testing a command

Export the commands from a module of their own, and run one in a test app:

```ts
import { runCommand } from 'hinojs/tasks'
import { createTestApp } from 'hinojs/testing'
import { options } from './app.js'
import { commands } from './commands.js'

const app = await createTestApp({ ...options, serve: false })
await runCommand(app, commands.seed, ['--count', '2'])
await app.close()
```

It parses and checks as the command line does, throws `UsageError` where the command line would
refuse, and returns what `run` returns, with its type.

The whole of it is in [examples/tasks](../examples/tasks/app.ts).
