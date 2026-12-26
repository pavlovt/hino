# Webhooks received

A sender of webhooks signs each request with a secret that you share with it. The signature
is over the bytes of the body as they were sent, so it cannot be checked against the parsed
value. `webhookSignature()` of `hinojs/webhooks` is a guard that checks it, and the time of the
request, and leaves the route its `body` schema. Hino receives webhooks here; it does not send
them.

```ts
import { Controller, createConfig, HttpCode, type Input, inject, Post, Public, UseGuards } from 'hinojs'
import { webhookSignature } from 'hinojs/webhooks'
import { z } from 'zod'

const Env = createConfig(z.object({ WEBHOOK_SECRET: z.string() }))

const orderPaid = { body: z.object({ type: z.literal('order.paid'), orderId: z.string() }) }

@Controller('webhooks')
export class WebhookController {
  @Public()
  @Post('orders', orderPaid)
  @UseGuards(webhookSignature({ secret: () => inject(Env).WEBHOOK_SECRET }))
  @HttpCode(204)
  orders({ body }: Input<typeof orderPaid>) {
    // The signature was right: `body` is what the sender signed, validated.
  }
}
```

Without a `scheme` the sender follows [Standard Webhooks](https://www.standardwebhooks.com):
the headers `webhook-id`, `webhook-timestamp` and `webhook-signature`, and a secret in base64,
with or without `whsec_` in front.

`secret` is the text, a list of texts, or a function that is called once when the app starts and
may `inject()`, as above. A secret that is missing or empty stops the app.

A request that does not pass is a `401` with the same words whatever failed. The log has the
reason, without the secret, the signature or the body:

```
warn Webhook signature refused { route: 'POST /webhooks/orders', reason: 'the timestamp is 912 s old' }
```

The OpenAPI document lists the headers and the `401`, and with `once` the `409` and the `503`.

The signature alone lets the same request pass again: see [Repeats](#repeats).

## What is signed

Only the body is signed, together with the id and the time where the scheme has them. **The
query, the path, `Content-Type` and every other header are not**: whoever has a signed request
can send it again with those changed. So take nothing that matters from them, such as GitHub's
`X-GitHub-Event` or a `?account=` of the URL; take it from the body.

## `@Public()`

A webhook has no user's token. `@Public()` takes off the guards that ask who is logged in,
those of the app and of the controller, and **leaves `webhookSignature()`**, also on a
[mounted router](middleware.md) with `public: true`.

Every other guard that `@Public()` would take off from its own place stops the app: a guard of
a route with `@Public()`, or a guard of a controller that is `@Public()` itself. So a guard of
your own around `webhookSignature()` cannot be dropped without a word: give
`webhookSignature()` to `@UseGuards` itself. It is for a route or a controller, not for
`createApp({ guards })`.

## Senders

`scheme` names how the sender signs, always with HMAC-SHA256:

| `scheme` | Sender | Headers | Secret |
| --- | --- | --- | --- |
| `'standard'` (default) | [Standard Webhooks](https://www.standardwebhooks.com) | `webhook-id`, `webhook-timestamp`, `webhook-signature` | base64, with or without `whsec_` |
| `'svix'` | [Svix](https://docs.svix.com/receiving/verifying-payloads/how-manual), such as Clerk and Resend | `svix-id`, `svix-timestamp`, `svix-signature` | base64, with or without `whsec_` |
| `'stripe'` | [Stripe](https://docs.stripe.com/webhooks#verify-manually) | `stripe-signature` | the text, `whsec_` included |
| `'github'` | [GitHub](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) | `x-hub-signature-256` | the text |
| `'slack'` | [Slack](https://docs.slack.dev/authentication/verifying-requests-from-slack) | `x-slack-signature`, `x-slack-request-timestamp` | the text |

```ts
import { inject, createConfig } from 'hinojs'
import { webhookSignature } from 'hinojs/webhooks'
import { z } from 'zod'

const Env = createConfig(z.object({ STRIPE_SECRET: z.string() }))

export const stripe = webhookSignature({ scheme: 'stripe', secret: () => inject(Env).STRIPE_SECRET })
```

Any other sender is described with an object, and its secret is used as the text it is:

| Field | Meaning |
| --- | --- |
| `header` | the header with the signatures |
| `prefix` | what stands in front of a signature, without commas or spaces; values that start otherwise are left alone |
| `encoding` | `'hex'` (default) or `'base64'` |
| `timestamp` | `{ header }` for a header of its own, `{ prefix }` for a value of the signature header |
| `signed` | what is signed: `{body}` and `{timestamp}`; default `{body}` |
| `id` | the field of a JSON body with the id of the delivery, for [`once`](#repeats) |

A time that is not part of `signed` protects nothing, so the app does not start with one.

```ts
import { webhookSignature } from 'hinojs/webhooks'

declare const secret: string

export const shop = webhookSignature({
  secret,
  scheme: { header: 'x-shop-hmac-sha256', encoding: 'base64' },
})
```

## The time

A request with a time is refused when that time is more than 5 minutes before or after this
server's clock, so keep the clock right (NTP). `tolerance` sets another number of milliseconds,
from 1000 to a day. The time of a request is in seconds since 1970; a time in milliseconds is refused.

**GitHub signs no time.** Whoever has seen one signed request can send it again at any later
moment, and the guard lets it pass. So does a sender of any scheme without `timestamp`. See
[Repeats](#repeats).

## A change of the secret

Give both secrets while the sender changes over, then take the old one away:

```ts
import { webhookSignature } from 'hinojs/webhooks'

declare const env: { WEBHOOK_SECRET: string; WEBHOOK_SECRET_OLD?: string }

const { WEBHOOK_SECRET, WEBHOOK_SECRET_OLD } = env
export const signed = webhookSignature({
  secret: WEBHOOK_SECRET_OLD ? [WEBHOOK_SECRET, WEBHOOK_SECRET_OLD] : WEBHOOK_SECRET,
})
```

## Repeats

A sender sends a delivery again when it got no answer in time, so the same one arrives twice.
And whoever has recorded a signed request can send it again while its time is good. With `once`
the handler runs once for each delivery:

```ts
import { Controller, createToken, HttpCode, type Input, inject, Post, Public, UseGuards } from 'hinojs'
import { redisStore } from 'hinojs/idempotency'
import { webhookSignature } from 'hinojs/webhooks'
import { Redis } from 'ioredis'
import { z } from 'zod'

declare const env: { STRIPE_SECRET: string; REDIS_URL: string }

const REDIS = createToken('REDIS', { factory: () => new Redis(env.REDIS_URL) })
const event = { body: z.object({ id: z.string(), type: z.string() }) }

@Controller('webhooks')
export class PaymentController {
  @Public()
  @Post('stripe', event)
  @UseGuards(
    webhookSignature({
      scheme: 'stripe',
      secret: env.STRIPE_SECRET,
      once: () => redisStore(inject(REDIS)),
    }),
  )
  @HttpCode(204)
  async receive({ body }: Input<typeof event>) {
    // Runs once for each event that it succeeds for.
  }
}
```

`once` takes a store of [idempotency keys](idempotency.md), or a function that is called once at
boot and may `inject()`. `redisStore(redis)` is shared by all instances; `memoryStore()` is for a
single process and forgets with it. It can be the store that `idempotency()` has: the keys do not
meet. The plugin itself is not needed, and `@Idempotent()` is not for this, since a webhook sender
does not send an `Idempotency-Key`.

| The delivery | Answer |
| --- | --- |
| is new | the handler's |
| was handled: the handler answered with a 2xx | the route's status for a handler that returns nothing, `204` or that of `@HttpCode()`, so the sender stops |
| failed: the handler threw or answered with another status, or the `body` schema refused it | it runs again |
| is being handled at this moment | `409`, so the sender comes again: the first may still fail |
| cannot be looked up, because the store does not answer | `503`, and nothing is done |

**What makes two requests the same delivery** is always something that is signed. The rest can be
changed by whoever sends a recorded request again, and does not make it a new one: other headers,
the query, another version, or another path to the same handler.

| Sender | A delivery is |
| --- | --- |
| Standard Webhooks, Svix | the id in `webhook-id` or `svix-id` |
| Stripe | the `id` of the event, in the body |
| Slack | the `event_id` of the Events API, in the body; for a command, the body with its time |
| GitHub | the body. `X-GitHub-Delivery` is not signed, so it is not looked at |
| a scheme of your own | the field of the JSON body that `id` of the scheme names; without it, what is signed |

- **GitHub: two events with the same body count as one.** Most bodies hold a time or a commit
  that makes them differ, but two runs of one `workflow_dispatch` may not. Leave `once` out where
  each of them matters.
- **GitHub does not send again by itself.** After a `409`, a `503` or a failed handler nothing comes
  until somebody presses "Redeliver" or a script does it through GitHub's API, so watch for failed
  deliveries there. In the other direction, "Redeliver" of a delivery that succeeded is answered
  with the `2xx` and does nothing until `keep` is over. To run it all the same, delete its key from
  the store first: the log line `Webhook sent again, and not handled again` has the `key`, which
  stands behind the prefix of the store (`hino:idempotency:`).
- **Each handler counts for itself.** A sender with two endpoints is heard at both when they are two
  methods. All paths and versions of one method are one place, and so are `/hook/acme` and
  `/hook/globex` behind `/hook/:tenant`: **of a delivery that is sent to both, the second is
  answered and dropped**, for nothing that is signed tells it from a replay. The `path` in the log
  line shows it. A secret for each tenant does not change that. Give each endpoint a method of its
  own, or do the work for all tenants in the one run, going by what the body says and not the path.
- **A delivery is remembered under the handler's first method, path and version.** Write new ones
  behind it, also in `['1', '2']`: when the first one changes, or the app's `prefix` does, a deploy
  forgets what was handled before it, and a repeat runs again.
- **The work has to be done, or in a durable queue, when the handler returns.** What it leaves running
  is not waited for, and when it fails nobody sends the delivery again. The same goes for a
  `Response` whose body is a stream: it counts as done before the stream has run. `@Sse()` and
  `@Socket()` with `once` stop the boot.
- **`app.close()` waits up to five seconds** for handlers that run, also when their sender has hung
  up, and answers new deliveries with `503`.
- **`keep` is how long a delivery is remembered**, seven days if you do not say. It has to be longer
  than the sender goes on trying (Stripe: three days), and it is at least twice the `tolerance`.
  Without a signed time, as with GitHub, a recorded request passes again when `keep` is over: take
  a larger one, or a unique column that is never emptied.
- **Exactly once it is not.** A process that dies after the work and before it is remembered, or a
  store that fails just then (the log says so), leaves work that is done again. The sender's tries
  are refused with `409` for up to a minute after a process died. Where a second time is wrong,
  write the id in the transaction that does the work, in a unique column.
- **The Redis must not evict keys** (`maxmemory-policy noeviction`): one that is a cache too may
  drop a delivery, and the repeat does the work again. Two apps on one Redis need two prefixes.
- **`memoryStore()` refuses new deliveries when it is full**, after some 100 000 of them within
  `keep`, instead of forgetting old ones.
- It is for the route of a controller, once for each: a mounted router with it stops the boot, and so
  do two different guards with `once` on one route.

`rateLimit()`, if the app uses it, counts refused requests: by address, a limit counts every
request, and a limit with another key counts the refusals of an address (see
[Rate limiting](rate-limiting.md)). Without it, nothing limits how often somebody may try.

### Slow work

A sender waits a few seconds for the answer. Give work that takes longer to a [queue](queues.md)
under the id of the delivery, and answer at once:

```ts
import { Controller, HttpCode, inject, Post, Public, UseGuards } from 'hinojs'
import { createQueue, Queues } from 'hinojs/queue'
import { webhookSignature } from 'hinojs/webhooks'
import type { Context } from 'hono'

declare const env: { WEBHOOK_SECRET: string }

const Deliveries = createQueue<{ delivery: string }>('deliveries')

@Controller('webhooks')
export class DeliveryController {
  private queues = inject(Queues)

  @Public()
  @Post()
  @UseGuards(webhookSignature({ secret: env.WEBHOOK_SECRET }))
  @HttpCode(204)
  async receive(_input: unknown, c: Context) {
    const delivery = c.req.header('webhook-id')!
    await this.queues.add(Deliveries, { delivery }, { id: delivery })
  }
}
```

The queue drops a job whose `id` is still waiting or running, and no longer. What comes later is
for `once`, on the same route, or for a unique column that the consumer writes in the transaction
that does the work.

## The raw body

`rawBody(c)` gives the body as the bytes that were sent. After the guard it costs nothing more:
the body is read once, the `body` schema validates it afterwards, and `c.req.json()` and
`c.req.raw` work too.

A handler that wants the bytes of a route without a signature asks for them in front of the
validation with `keepRawBody`:

```ts
import { Controller, keepRawBody, Post, rawBody, Use } from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'

@Controller('imports')
export class ImportController {
  @Post('', { body: z.object({ name: z.string() }) })
  @Use(keepRawBody)
  async store(_input: unknown, c: Context) {
    return { bytes: (await rawBody(c)).byteLength }
  }
}
```

A route without a `body` schema needs neither: call `rawBody(c)` before anything else reads the
body.

- **The body limit holds.** A controller's route takes 1 MiB unless it says otherwise. GitHub
  sends up to 25 MB: give that route `@BodyLimit(25 * 1024 * 1024)`
  (see [`@BodyLimit`](validation.md)). There is no option of the guard for it.
- **Where no limit has run, it is 1 MiB:** behind the guard on a mounted router, on a route
  with `@BodyLimit(false)`, and for `rawBody()` or `keepRawBody` in the `middleware` of
  `createApp`. Middleware of the app runs before a route is chosen, so a route's larger limit
  cannot hold there: put `@Use(keepRawBody)` on the route instead.
- **Nothing may read the body in front.** Middleware that calls `c.req.json()` or
  `c.req.text()`, or reads `c.req.raw`, leaves nothing that is sure to be what was sent, and the
  request is a `500` whose log says so. The same when a server in front of the app has read the
  body. Middleware that puts another body in the place of the request's, unread and with no
  `Content-Length` that shows it, cannot be noticed: the signature then does not match.
- **Nothing is decoded.** A request with `Content-Encoding: gzip` is checked as the bytes that
  arrived, and Hino does not unpack it, so a `body` schema refuses it. The senders above send no
  coded bodies; turn compression of requests off in a proxy in front.
- **Bytes need not be text.** The check is over bytes, whatever they are.
- **Uploads.** The whole body is held in memory to check it, also for a handler that uses
  `uploadParts()`.

## Testing

Sign the request as the sender does:

```ts
import { createHmac } from 'node:crypto'

export function signed(secret: string, id: string, body: string) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64'))
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64')
  return {
    'content-type': 'application/json',
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${signature}`,
  }
}
```

The [webhooks example](../examples/webhooks/app.ts) has a sender of Standard Webhooks and
GitHub, a queue, and tests.

All the examples are described in [Examples](examples.md).
