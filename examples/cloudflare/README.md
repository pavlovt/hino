# Cloudflare Workers

A notice board on Cloudflare Workers, explained in [the guide](../../docs/cloudflare.md): a
posted notice goes into a queue, its consumer pins it to the board and tells every open
WebSocket, and a Cron Trigger sends a summary each hour. It needs no database and no account:
`wrangler dev` runs it on this machine, with a local queue and local Durable Objects.

| File             | What it is                                                                  |
| ---------------- | --------------------------------------------------------------------------- |
| `app.ts`         | the routes, the socket, the consumer and the job, and the app's `options()` |
| `main.ts`        | the Worker: `createWorker()` and the two Durable Object classes             |
| `wrangler.jsonc` | the bindings, the queue, the Cron Trigger and the compatibility date        |
| `tsconfig.json`  | what `wrangler` compiles the decorators with, and what `tsc` checks with    |
| `app.test.ts`    | the app on Node with fakes for the bindings, and the Cron Triggers compared |

## Run it

In a project of your own, copy the folder and install the packages:

```powershell
npm install hinojs hono zod
npm install --save-dev wrangler typescript
npx wrangler dev
```

Then, in another terminal:

```sh
curl http://127.0.0.1:8787/notices
curl -X POST http://127.0.0.1:8787/notices -H "content-type: application/json" -d '{"text":"Lunch at noon"}'
curl "http://127.0.0.1:8787/cdn-cgi/local/scheduled?cron=0+*+*+*+*"
```

A WebSocket at `ws://127.0.0.1:8787/notices/live` gets the board, each new notice and the
summary. The last `curl` stands for the Cron Trigger, which does not ring by itself here.

For types that come from `wrangler.jsonc`, install `@types/node`, run `npx wrangler types` and
delete the `declare global` block of `app.ts`. `npx tsc` then checks `app.ts` and `main.ts`.

In this repository, `pnpm build` and then `npx wrangler dev` in this folder.

## Put it on your account

`npx wrangler login`, create the two queues (`npx wrangler queues create notices` and
`notices-dead`), then `npx wrangler deploy`. This was not tried: no part of the example was
deployed to a real account.
