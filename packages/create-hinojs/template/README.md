# A Hino app

Made with `create-hinojs`. [Hino](https://github.com/pavlovt/hino) adds controllers,
dependency injection, validation and lifecycle to a [Hono](https://hono.dev) app.

## Commands

| Command     | What it does                                                           |
| ----------- | ---------------------------------------------------------------------- |
| `dev`       | starts the server on http://localhost:3000 and restarts it on a change |
| `test`      | runs the tests once                                                    |
| `typecheck` | checks the types, without output                                       |
| `task`      | runs a command of `src/task.ts` without the server: `pnpm task hello`  |
| `build`     | compiles `src` to JavaScript in `dist`                                 |
| `start`     | runs the built app: `node dist/main.js`                                |

Run them with your package manager: `pnpm dev`, `npm run dev`. npm takes flags for itself, so give
it a command's arguments after `--`: `npm run task -- hello --name Ada`.

Try it: `GET http://localhost:3000/hello/Ada` answers `{"message":"Hello, Ada"}`, and
`GET /health` says whether the app is up. `PORT` changes the port.

## Files

| File                      | What it is                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`             | starts the server                                                                                                      |
| `src/app.ts`              | the app's options: its list of controllers. A test builds the app from the same options                                |
| `src/hello.controller.ts` | a controller: a class whose methods are routes                                                                         |
| `src/greeting.service.ts` | a service: a class that the controller gets with `inject()`                                                            |
| `src/task.ts`             | the commands of `pnpm task`: they use the app, and start no server                                                     |
| `src/app.test.ts`         | tests that call the routes without a server                                                                            |
| `tsconfig.json`           | TypeScript, set up for the standard decorators Hino uses                                                               |
| `tsconfig.build.json`     | the same, for `build`                                                                                                  |
| `vitest.config.ts`        | Vitest, with the plugin that compiles those decorators                                                                 |
| `pnpm-workspace.yaml`     | for pnpm: lets it install esbuild without a question. Written when pnpm makes the project, outside of a pnpm workspace |
| `AGENTS.md`, `CLAUDE.md`  | a note for coding agents: Hino has Nest's decorator names, and another API                                             |

## Where to go next

The guides and one small tested app per feature come with the package:

- `node_modules/hinojs/docs/README.md` lists the guides.
- `node_modules/hinojs/examples/README.md` lists the examples by task.

To add a route, write a method in a controller. To add a controller, write the class and
put it in the list in `src/app.ts`. A service needs no list.
