# React, Vue and Angular with re-runes and torioki

A front end that fetches in the browser can have its data written once and shown by React, Vue or Angular. Two
libraries do it. [re-runes](https://pavlovt.github.io/projects/re-runes/) brings Svelte's runes (`$state`,
`$derived`, `$effect`) to the three, in files that end in `.rune.ts`.
[torioki](https://pavlovt.github.io/projects/torioki/) is an HTTP client that keeps answers and drops them after a
write. With Hino, each does one thing:

- Hino's [typed client](client.md) makes the calls: `calls.tasks.get.request(…)` gives the URL, the method and the
  body, typed by the controller, and sends nothing.
- torioki sends the call and keeps the answer.
- re-runes makes the answer state that a component reads.

The code here is from the task tracker of the repository. Its data is one package of rune files,
[`tracker-client`](https://github.com/pavlovt/hino/tree/main/integrations/tracker-client), with no component and no
name of a framework. The app in React, with all pages, is
[`react`](https://github.com/pavlovt/hino/tree/main/integrations/react). Two small apps use the same package in Vue
([`tracker-vue`](https://github.com/pavlovt/hino/tree/main/integrations/tracker-vue)) and Angular
([`tracker-angular`](https://github.com/pavlovt/hino/tree/main/integrations/tracker-angular)).

You need torioki 0.31.0 or later and `@re-runes/*` 0.19.0 or later. A rune file then imports from
`torioki/re-runes`, which the plugin or the builder of re-runes reads as the entry of your app's framework. With
older versions a rune file names its framework, as in `torioki/re-runes/react`.

## The client

```ts no-check
// api.ts
import { createClient, ToriokiError } from 'torioki';
import { bind } from 'torioki/re-runes';
import { CHANGING, ClientError, trackerClient } from 'tracker-api/client';

export const api = createClient({
  fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
  cache: { staleTime: 60_000 },
  invalidates: CHANGING, // ['/api/projects', '/api/tasks']
  writeId: true,
  mapError: (error) => {
    if (!(error instanceof ToriokiError) || !error.response) return error;
    const problem = error.data as { message?: string } | undefined;
    return new ClientError(error.response.status, { detail: problem?.message, ...problem }, error.response);
  },
});

export const { query, action } = bind(api);

export const calls = trackerClient();
```

`bind(api)` names the client once. `calls` is Hino's typed client: a `query` takes one of its calls, and
`api.send` sends one. `mapError` turns a failure into the error of Hino's client, so that one function reads the
message of both. The other options are explained below.

## query or resource

The tracker takes `query` for every read, but one.

### A read is a query

```ts no-check
// board.rune.ts, in the class of the board
project = $state.raw(
  query(() => {
    const { id } = this;
    return id ? this.tracker.session.mine(calls.projects.get.request({ params: { id } })) : null;
  }),
);
tasks = $state.raw(
  query(
    () => {
      const { id: projectId, search, assignee } = this;
      if (!projectId) return null;
      const query = { search: search || undefined, assignee: assignee || undefined };
      return this.tracker.session.mine(calls.projectTasks.list.request({ params: { projectId }, query }));
    },
    { keepPrevious: true },
  ),
);
```

The source is a function that returns a call, or `null` for nothing. It reads `$state`, here the address, so a new
filter is a new call. A component reads `project.current`, `loading` and `error`.

In a class, keep a query or an action in a `$state.raw` field, as here, and not in a `$state` one.

An answer of this API belongs to one person, is shown on several pages, and is made old by a write or by an event.
torioki covers all three:

- `session.mine` puts the person into the key of the answer (`cache.scope`).
- Pages share the cache: the settings and the page of a task ask for the same project, and one request is made.
- A write drops answers by path, and what is on the screen is asked for again.

### Who is here is a resource

```ts no-check
// session.rune.ts
me: Resource<Me>;

constructor() {
  this.me = $state.raw(
    resource(({ signal }) => api.send(calls.account.me.request(), { signal, cache: false }), {
      name: 'me',
      groups: [visitor],
    }),
  );
}

mine<Call extends object>(call: Call): (Call & { cache: { scope: string } }) | null {
  const { id } = this;
  return id ? { ...call, cache: { scope: id } } : null;
}
```

```ts no-check
// visitor.ts
import { resourceGroup } from '@re-runes/core/runes/reactivity';

export const visitor = resourceGroup('visitor', { tabs: 'hino-tracker/visitor' });
```

This `resource` is re-runes' own, from `@re-runes/core/runes/reactivity`, with `api.send` as its fetcher. The answer
about who is here has to leave the screen at once when somebody signs in or out: in this tab, in another one, or
while Back kept the page. `clear()` of its group does that, and `tabs` carries it to the other tabs. A query shows
its old answer until the new one is there. `cache: false` keeps torioki from giving the answer of before the
`clear()` again.

### The bound resource

`bind(api)` has a third form, a `resource` of re-runes with torioki under it. The tracker does not use it. This is
[torioki's example](https://pavlovt.github.io/projects/torioki/docs/re-runes/):

```ts no-check
// api.ts
export const { query, action, stream, resource } = bind(api)

// todos.rune.ts
export const filter = $state({ done: false })
export const todos = resource<Todo[]>(() => ({ url: '/todos', query: { done: filter.done } }), { initial: [] })

// The POST drops `/todos`, and `todos` hears it: no `refetch()` and no `invalidate()` here.
export const add = action(async (title: string) => {
  await api.post('/todos', { title })
})
```

It is for the writes of re-runes on an answer (`set()`, `update()`, `begin()`), for groups and `when`, and for
server rendering with `load()` and `dehydrate()`. A write through the client is shown, as with a query, and so is
`api.invalidate()`.

It was not right for `/api/me`. The bound resource asks again when everything is dropped, and everything is dropped
because of what `/api/me` says.

| Take | When |
| --- | --- |
| `query` | An answer of the API is shown: kept by person with `scope`, shared by pages, dropped by path. |
| `resource` of `bind(api)` | You want re-runes' writes, groups, `when` or `load()` and `dehydrate()` on an answer that writes drop. |
| `resource` of re-runes | A `clear()` has to take the answer off the screen, and a drop must not ask again, as with who is here. |

A resource keeps an answer by the call alone and does not know who asked. A bound one that belongs to a person
needs a `clear()` at sign-out, or a group.

## Writes

A write is a method of the page, and it throws what the API refused:

```ts no-check
// board.rune.ts
readonly add = async (body: { title: string }) => {
  if (this.id) await api.send(calls.projectTasks.create.request({ params: { projectId: this.id }, body }));
};
```

A form or a button wraps it in a `Submission`, which holds an `action` of torioki and what the API said:

```ts no-check
// submission.rune.ts, shortened
export class Submission<Input = void> {
  #work: ReturnType<typeof action<Input, true>>;
  refusal = $derived.by((): Refusal | undefined => refusalOf(this.#work.error));

  constructor(write: (input: Input) => Promise<unknown>) {
    this.#work = $state.raw(
      action(async (input: Input) => {
        await write(input);
        return true as const;
      }),
    );
  }

  get pending() {
    return this.#work.pending;
  }

  messageFor(field: string) {
    return this.refusal?.issues.find(({ path }) => path === field)?.message;
  }

  async run(input: Input): Promise<boolean> {
    if (this.#work.pending) return false;
    return (await this.#work.run(input)) === true;
  }
}
```

`run()` never rejects. It gives `true` when the write was done, so a form can empty its fields. `message`, which is
left out here, is a sentence for the user.

### What a write drops

`invalidates: CHANGING` in the client says it: a write drops everything at and below `/api/projects` and
`/api/tasks`. What is on the screen is asked for once, and the rest when it is shown next.

Two writes differ. Creating a project takes `invalidates: false` and drops the list after the address has changed,
so that the list is not loaded for a page that goes. Deleting a task or a project calls `stop()` on the queries of
the page first, and `refetch()` if the API refuses.

### Changes of other people

```ts no-check
// member-page.rune.ts
$effect(() => {
  const project = this.#followed;
  if (project) return followChanges(api, ...changesOf(project));
});
```

`followChanges` of `torioki/browser` listens to the [event stream](streaming.md) of the project and drops what
changed. `writeId: true` of the client sends an id with each write, the API puts it into the event, and
`changesOf` reads it back. So a write of your own loads once: after the write, and not again after its event. The
controller reads the header:

```ts no-check
// live.ts of the API
const writeOf = (c: Context) => c.req.header('x-torioki-write')?.slice(0, 64)
```

When the stream ends, nobody says any more what changes, so the kept answers of the project go
(`dropAtEnd`). That is why `staleTime` can be as long as a minute.

## Keeping people apart

Nothing of one person may be left for the next one. Each of these does a part of it:

- **`session.mine(call)`.** Every call of the data goes through it. It gives `null` while it is not known who is
  here, so nothing is asked for or shown, and the person is in the key of the answer.
- **The group with `tabs`.** `visitor.clear()`, at each sign-in and sign-out, makes "who is here" unknown in every
  tab, and so does a page that Back restores. The `resource` of the session is its one member. A write that leads to
  another page asks first whether its person is still here: `visitor.begin()` and `cleared`.
- **The drop when the person changes.** The keys keep the answers apart already. This takes what is left out of
  memory, and opens the stream of a project again as the new person:

  ```ts no-check
  // frame.rune.ts
  let last: string | null | undefined;
  $effect(() => {
    const { id } = session;
    if (last && last !== id) void api.invalidate();
    last = id;
  });
  ```

- **`cache: 'no-store'` on `fetch`.** torioki keeps the answers, and the browser none. Without it, a page that Back
  loads anew could take `/api/me` from the browser's own cache, as it was before a sign-out.

The session can also change where no tab hears of it, for example when it ends. So each page that is opened asks
again who is here, unless one did a second ago, and so does a page that is refused with a 401.

## Three frameworks

The package imports the runes from `@re-runes/core/runes` and torioki from `torioki/re-runes`. The plugin or the
builder of re-runes in each app reads them as its own framework. What differs is where the class of a page is made.

React, with `useFactory`:

```tsx
import { useFactory } from '@re-runes/react'
import { BoardPage as Page } from 'tracker-client/board.rune'
import { tracker } from 'tracker-client/tracker.rune'

export function BoardPage() {
  const page = useFactory(() => new Page(tracker))
  const project = page.project.current
  // ...
}
```

Vue, in `setup`:

```vue
<script setup lang="ts">
import { BoardPage } from 'tracker-client/board.rune';
import { tracker } from 'tracker-client/tracker.rune';

const page = new BoardPage(tracker);
</script>

<template>
  <h1 v-if="page.project.current">{{ page.project.current.name }}</h1>
</template>
```

Angular, in a field:

```ts no-check
export class BoardPage {
  page = new Board(tracker);
}
```

What differs beside this:

- **When a query stops.** In React, when the last component that reads it goes. In Vue and Angular, with the
  component that made it. A query that a module makes is followed for ever in Vue and Angular. Do not call `query()`
  in the body of a React component: each render would make another one.
- **React Compiler** is on in the React app, and a page class needs nothing for it: a `$derived` of the class, such as
  `columns`, can be read inside the JSX. The plugin of re-runes comes before the compiler in `vite.config.ts`. With
  `@re-runes/*` before 0.19.0 such a read stayed one answer behind.
- **Angular** has no zone here. A change from the stream shows with no click, because what the template reads is a
  signal of re-runes. The functions of the board's buttons are made once for each card, so that a form keeps its
  input.

The same tests of `tracker-client` run once in each framework, through a mounted component. Only one file for each
knows the framework:
[`test/mount.tsx`](https://github.com/pavlovt/hino/blob/main/integrations/tracker-client/test/mount.tsx),
[`mount-vue.ts`](https://github.com/pavlovt/hino/blob/main/integrations/tracker-client/test/mount-vue.ts) and
[`mount-angular.ts`](https://github.com/pavlovt/hino/blob/main/integrations/tracker-client/test/mount-angular.ts).

## Where to look

| Folder of [`integrations`](https://github.com/pavlovt/hino/tree/main/integrations) | What is in it |
| --- | --- |
| `tracker-client` | The data: queries, writes, address, session. Its tests run in React, Vue and Angular. |
| `react` | The whole tracker in React, with React Compiler. |
| `tracker-vue`, `tracker-angular` | The sign-in and the board with its live changes. |
| `api` (package `tracker-api`) | The Hino API of all the trackers, and its typed client. |

In `integrations`, after `pnpm install`:

```powershell
pnpm --filter tracker-react dev:api  # the API on port 4000
pnpm --filter tracker-react dev      # http://localhost:3000, in a second terminal
```

As in production, one process with the built app, which `serveApp()` of `hinojs/node` serves beside `/api`:

```powershell
pnpm --filter tracker-react build
pnpm --filter tracker-react start    # http://localhost:3000
```

Put your own settings, with a secret of your own, in `react/.env`; `.env.example` shows them. The tests of the data
are `pnpm --filter tracker-client test`. The browser tests are `pnpm test:e2e --project=react`, after `pnpm build`.

For how Hino works with a framework that renders on the server, see [web frameworks](web-frameworks.md).
