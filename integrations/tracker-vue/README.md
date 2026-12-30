# A check of `tracker-client` in Vue

Not a whole tracker: the sign-in and the board of a project, with its live changes, on
[`tracker-client`](../tracker-client) as it is. It shows that rune files with torioki, which name no framework, work in
the life of a Vue component. All pages are in the React tracker, [`react`](../react).

- Each component makes the class of its page in `setup`: `const page = new BoardPage(tracker)`. Its requests and its
  stream end with the component.
- The tests of `tracker-client` run in Vue too, through [`test/mount-vue.ts`](../tracker-client/test/mount-vue.ts):
  `pnpm --filter tracker-client test --project=vue`.
- The browser test is [`e2e/live.spec.ts`](../e2e/live.spec.ts): `pnpm test:e2e --project=tracker-vue`, after a build.

```powershell
pnpm --filter tracker-vue dev:api  # the API on port 4000
pnpm --filter tracker-vue dev      # http://localhost:3000, in a second terminal
```

The libraries: [re-runes](https://pavlovt.github.io/projects/re-runes/) and [torioki](https://pavlovt.github.io/projects/torioki/). The guide for the two together is
[React, Vue and Angular with re-runes and torioki](https://pavlovt.github.io/projects/hino/docs/re-runes/).
