# A check of `tracker-client` in Angular

Not a whole tracker: the sign-in and the board of a project, with its live changes, on
[`tracker-client`](../tracker-client) as it is. It shows that rune files with torioki, which name no framework, work in
the life of an Angular component. All pages are in the React tracker, [`react`](../react), and the tracker with torioki
alone in Angular is [`angular`](../angular).

- Each component makes the class of its page in a field: `page = new BoardPage(tracker)`. Its requests and its stream
  end with the component.
- There is no zone.js. A change from the stream is shown because what the template reads are signals of re-runes.
- The tests of `tracker-client` run in Angular too, through [`test/mount-angular.ts`](../tracker-client/test/mount-angular.ts):
  `pnpm --filter tracker-client test --project=angular`.
- The browser test is [`e2e/live.spec.ts`](../e2e/live.spec.ts), after a build.

```powershell
pnpm --filter tracker-angular dev:api  # the API on port 4000
pnpm --filter tracker-angular dev      # http://localhost:3000, in a second terminal
```

The libraries: [re-runes](https://pavlovt.github.io/projects/re-runes/) and [torioki](https://pavlovt.github.io/projects/torioki/). The guide for the two together is
[React, Vue and Angular with re-runes and torioki](https://pavlovt.github.io/projects/hino/docs/re-runes/).
