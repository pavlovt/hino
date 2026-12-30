# Hino inside Next.js, SvelteKit, Nuxt and Angular

One app, a task tracker, built four times: with sign-in, projects and their members, a board, tasks,
comments, files and pages that follow what others do. The back end, `api`, is the same Hino app each time. It runs
inside the web framework's server, so there is one thing to start and to deploy.

| Folder | What it is |
| --- | --- |
| [`api`](api) | The Hino app: controllers, guards, database, sign-in with better-auth, files, live changes, and a typed client. It has its own tests. |
| [`nextjs`](nextjs) | The pages with Next.js: server components and server actions, and torioki for the board. |
| [`sveltekit`](sveltekit) | The pages with SvelteKit: `load` functions and form actions. |
| [`nuxt`](nuxt) | The pages with Nuxt: queries of torioki, and the typed client. |
| [`angular`](angular) | The pages with Angular: signals, and [torioki](https://pavlovt.github.io/projects/torioki/) as the HTTP client with a cache. |
| [`ui`](ui) | The style that the trackers share. |
| [`e2e`](e2e) | One browser test, with two people who work on a project. The four apps pass it, and so does the React one below. Another one, without a browser, renews a session while a page is rendered. Angular has a few tests more, for its cache and its failures. |

The guides explain how it works and why:
[Web frameworks](../docs/web-frameworks.md), [Next.js](../docs/nextjs.md),
[SvelteKit](../docs/sveltekit.md), [Nuxt](../docs/nuxt.md) and [Angular](../docs/angular.md).

## The tracker with re-runes

The same tracker once more, as an app that fetches in the browser, with
[torioki](https://pavlovt.github.io/projects/torioki/) and [re-runes](https://pavlovt.github.io/projects/re-runes/).
[re-runes and torioki](../docs/re-runes.md) explains it, and when to take `query` or `resource`. One process serves
the built app and `api`.

| Folder | What it is |
| --- | --- |
| [`react`](react) | All pages with React, re-runes and React Compiler. |
| [`tracker-client`](tracker-client) | What the three with re-runes share: the queries, the writes, the address and the session, in one set of rune files. Its tests run in React, Vue and Angular. |
| [`tracker-vue`](tracker-vue) | A check of `tracker-client` in Vue: the sign-in and the board with its live changes. |
| [`tracker-angular`](tracker-angular) | The same check in Angular. |

The React one starts with `pnpm --filter tracker-react dev:api` (the API, on port 4000) and, in a second terminal,
`pnpm --filter tracker-react dev` (`http://localhost:3000`). `pnpm --filter tracker-react start` serves the built app
at the same address, after `pnpm build`. The same commands work with `tracker-vue` and `tracker-angular`. Each has its
own README: [`react`](react/README.md), [`tracker-vue`](tracker-vue/README.md) and
[`tracker-angular`](tracker-angular/README.md).

## The store

A second application, a shop. It has one back end, `store-api`, and four front ends. [GraphQL](../docs/graphql.md)
explains both sides.

| Folder | What it is |
| --- | --- |
| [`store-api`](store-api) | The Hino app: a GraphQL endpoint, services, database, sign-in with better-auth and photo uploads. |
| [`store`](store) | The pages with SvelteKit, written in BraceML. They reach `store-api` inside SvelteKit's server. |
| [`store-react`](store-react) | The same pages with React and [re-runes](https://pavlovt.github.io/projects/re-runes/), which fetches in the browser. One process serves the built app and `store-api`. |
| [`store-vue`](store-vue) | The same pages with Vue and re-runes, built the same way. |
| [`store-angular`](store-angular) | The same with Angular 22 and re-runes. |
| [`store-client`](store-client) | What the three with re-runes share: the queries, the mutations and the address, in one set of rune files. |
| [`store-documents`](store-documents) | The documents of the queries, typed by gql.tada, for the front ends other than `store`. |

The SvelteKit one starts with `pnpm --filter store dev`, and [`store/README.md`](store/README.md) says more.
For the one with React see [`store-react/README.md`](store-react/README.md), with Vue
[`store-vue/README.md`](store-vue/README.md), and with Angular [`store-angular/README.md`](store-angular/README.md).

## Start one

This folder is a workspace of its own. It takes `hinojs` from npm. You need Node 22.17 or newer, and no
database: without `DATABASE_URL` the API uses PGlite, a PostgreSQL that keeps its data in the folder `.data`.

```powershell
cd integrations
pnpm install
pnpm build
cp nextjs/.env.example nextjs/.env
pnpm --filter tracker-nextjs dev
```

Put a secret of your own in the `.env` file. The app is at `http://localhost:3000`. For the others, use
`sveltekit`, `nuxt` or `angular` in place of `nextjs`.

To change the API while a web app runs, let it compile in a second terminal, and start the web app again
after a change:

```powershell
pnpm --filter tracker-api dev
```

## Test

```powershell
pnpm test
pnpm test:e2e
```

The first tests the two APIs and `tracker-client`. The second starts the builds of the trackers and of the two checks,
each with an empty database, on the ports 4101 to 4107, and goes through them with a browser. It needs `pnpm build` before it, and a browser:
`pnpm --filter tracker-e2e exec playwright install chromium`, or `$env:BROWSER_CHANNEL = 'msedge'` for one
that is installed.

## Take one for your project

Copy `api`, `ui` and one of the web apps, and remove the others from `pnpm-workspace.yaml`. In production,
set `DATABASE_URL` and run the migrations with `pnpm --filter tracker-api db:migrate`.
