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

The OpenAPI document lists the headers and the `401`.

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
Answer fast, and give the work to a [queue](queues.md) under the id of the delivery:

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

`rateLimit()`, if the app uses it, counts refused requests: by address, a limit counts every
request, and a limit with another key counts the refusals of an address (see
[Rate limiting](rate-limiting.md)). Without it, nothing limits how often somebody may try.

The queue drops a job whose `id` is still waiting or running, and no longer. So the consumer
has to see to what comes later: a unique column for the id in your database, written in the
transaction that does the work. `@Idempotent()` is not for this, since a webhook sender does
not send an `Idempotency-Key`.

For work without a database, the store of [idempotency keys](idempotency.md) remembers what was
done, for as long as you say. It is used here without its plugin:

```ts
import { randomUUID } from 'node:crypto'
import { ConflictException, Controller, HttpCode, Post, Public, UseGuards } from 'hinojs'
import { redisStore } from 'hinojs/idempotency'
import { webhookSignature } from 'hinojs/webhooks'
import type { Context } from 'hono'
import { Redis } from 'ioredis'

declare const env: { WEBHOOK_SECRET: string; REDIS_URL: string }
declare function work(): Promise<void>

const MINUTE = 60_000
const seen = redisStore(new Redis(env.REDIS_URL), { prefix: 'hino:webhook:' })

@Controller('webhooks')
export class OnceController {
  @Public()
  @Post('once')
  @UseGuards(webhookSignature({ secret: env.WEBHOOK_SECRET }))
  @HttpCode(204)
  async receive(_input: unknown, c: Context) {
    const delivery = c.req.header('webhook-id')!
    const owner = randomUUID()
    // For longer than the work can take: a process that dies in it keeps the id for so long.
    const before = await seen.claim(delivery, owner, 'delivery', 5 * MINUTE)
    if (before?.response !== undefined) return // done
    if (before) throw new ConflictException('This delivery is being handled') // the sender asks again
    try {
      await work()
    } catch (error) {
      await seen.release(delivery, owner)
      throw error
    }
    await seen.keep(delivery, owner, { request: 'delivery', response: 'done' }, 7 * 24 * 60 * MINUTE)
  }
}
```

- **Keep the id for longer than a repeat can come:** with a signed time, twice the `tolerance`
  for somebody who has seen the request, and for the sender's own repeats as long as it goes on
  trying, which for some is days. Without a signed time, as with GitHub, a repeat can come at any
  time: only a unique column that is never emptied holds.
- **A process that dies between the work and `keep`** leaves work that is done again. Where that is
  wrong, write the id in the transaction that does the work.
- **The Redis must not evict keys** (`maxmemory-policy noeviction`): one that is a cache too may
  drop an id, and the repeat does the work again.
- Not a [lock](locks.md), which forgets as soon as the work is done, and not the
  [cache](cache.md): of two requests at the same time both would find nothing in it, and a store
  that fails answers as an empty one.

Which id to use:

| Sender | Id of the delivery | Signed |
| --- | --- | --- |
| Standard Webhooks | the `webhook-id` header | yes |
| Stripe | `id` of the event, in the body | yes |
| Slack, Events API | `event_id`, in the body | yes |
| GitHub | the `X-GitHub-Delivery` header | **no** |

GitHub's id finds its own redeliveries, but whoever sends a captured request again can give it
another. Key on what is signed there: a SHA-256 of `rawBody(c)`, as the example does. Two equal
payloads then count as one.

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
