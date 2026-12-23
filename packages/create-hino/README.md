# create-hino

Starts a [Hino](https://github.com/pavlovt/hino) project.

```sh
pnpm create hino my-app
cd my-app
pnpm install
pnpm dev
```

`npm create hino my-app`, `yarn create hino my-app` and `bun create hino my-app` do the
same. The folder must be new or empty.

It copies a small project and asks nothing:

- a controller, a service and a test,
- TypeScript set up for the standard decorators Hino uses,
- Vitest with the plugin that compiles them,
- a note for coding agents (`AGENTS.md`), because Hino has Nest's decorator names and
  another API.

It is a template, not a generator: there is no command to add a controller. Write the
class and put it in the list in `src/app.ts`.
