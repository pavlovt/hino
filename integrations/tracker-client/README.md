# What the trackers with re-runes share

The data of the tracker: its queries, its writes, the address and who is signed in, written once with
[torioki](https://pavlovt.github.io/projects/torioki/) and [re-runes](https://pavlovt.github.io/projects/re-runes/). The
files import the runes from `@re-runes/core/runes` and torioki's forms from [`src/api.ts`](src/api.ts), and each app
compiles them with the package of its own framework. There is no build here, no component and no name of a framework.

- `tracker` in [`src/tracker.rune.ts`](src/tracker.rune.ts) is there once: the address (`router`) and who is here
  (`session`). A component imports it.
- `Frame` goes on for as long as the app is open, and is made by the component around all pages.
- Each page is a class that its component makes: `ProjectsPage`, `BoardPage`, `TaskPage`, `SettingsPage`, and
  `EntryPage` for signing in and up. `useFactory(() => new BoardPage(tracker))` in React, `new BoardPage(tracker)` in the
  setup of a component of Vue and in a field of one of Angular. Its requests and its stream end with the component.
- A write is a method of the page, which throws what was refused. `new Submission(page.add)` is the form or the button for
  it: `pending`, `message`, `messageFor('title')`, and `run()`, which gives `true` when it was done.
- The address says what a page asks for. When it leads away, the sources give nothing and the requests are stopped, also
  where the framework takes the component away later.
- `failure` of a page is the status to show in its place. A page that is open goes only at a 401, 403 or 404.

## `query` or `resource`

Everything is a `query` but one: who is here (`session.me`) is a `resource` of re-runes.

- An answer of the API belongs to one person, is shown on several pages, and is made old by a write or by an event.
  torioki does all three: `scope` keeps the people apart, the cache is shared by the pages, and a write drops by path.
- Who is here has to be gone at once, on the screen too, when somebody signs in or out: here, in another tab, or while
  Back kept the page. `clear()` of a group with `tabs` does that. A query shows its old answer until the new one is there.
- It is not the `resource` of `bind(api)`. That one asks again when everything is dropped, and everything is dropped
  because of what this one says.

## Nothing of one person is left for the next

- All calls go through `session.mine(call)`. It gives `null` while it is not known who is here, so nothing is asked for and
  nothing is shown, and it puts the person into the key of the answer.
- `visitor.clear()`, at each sign-in and sign-out, makes it unknown in every tab, and so does a page that Back restores.
- The session can also change where no tab hears of it. Each page that is opened asks again who is here, unless one did a
  second ago, and so does a page that is refused with a 401.
- The browser keeps no answer in its own cache (`fetch` in `src/api.ts`): Back can load a page anew, and `/api/me` would then
  come from there, as before the sign-out.
- When the person changes, `Frame` drops all that is kept, and the stream of the project is opened again.
- A write that leads to another page asks first whether its person is still here: `visitor.begin()` and `cleared`.

## What each write drops

A write drops everything at and below `/api/projects` and `/api/tasks` (`CHANGING` of `tracker-api`). What is on the
screen is asked for once, and the rest when it is shown next. The event of the write has its id, and drops nothing again.

| Write | Drops | Then |
| --- | --- | --- |
| `BoardPage.add`, `move` | `CHANGING` | |
| `TaskPage.save`, `comment`, `attach`, `detach` | `CHANGING` | |
| `SettingsPage.invite`, `dismiss`, `save` | `CHANGING` | |
| `ProjectsPage.create` | the list, once the address is the board's | the board |
| `TaskPage.remove`, `SettingsPage.remove` | `CHANGING`, with the queries of the page stopped before | the board, the list |
| ... refused | nothing; the queries go on | |
| `session.enter`, `leave` | who is here, in every tab; then all | the projects, the sign-in |
| the event of another person's change | the project and all tasks | |
| the end of the stream, a second after the last page | the project and all tasks | |

## The tests

`pnpm test`, with the real API in the same process, and every request counted. They run through a mounted component, in
React, Vue and Angular: `pnpm test --project=vue` is one of them. [`test/mount.tsx`](test/mount.tsx),
[`test/mount-vue.ts`](test/mount-vue.ts) and [`test/mount-angular.ts`](test/mount-angular.ts) are the only files that
know the framework: each renders a component that makes an instance and shows what is read of it. For another framework,
write that one file and its entry in `vitest.config.ts`.

## Angular

One case does not run in Angular, "a new project leads to its board". Angular renders in a later task, and React and Vue
before it. So when `ProjectsPage.create` drops the list right after the address has changed, the query of the list has
not read the new address, and torioki asks for it once more. Nothing wrong is shown.

## A workaround

In React, a value that is read through `createSubscriber` is not followed when it is reached through a field of a rune
class (`page.tasks.current`), unless an `$effect` reads it. torioki's `query` and `action` are made that way. So
`Submission` has an effect that reads its action, and an effect of `MemberPage` reads its queries, by `failure`. Both are
marked `WORKAROUND re-runes`. Vue does not need them: it follows such a value without an effect.
