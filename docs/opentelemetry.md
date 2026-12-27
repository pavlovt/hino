# OpenTelemetry

`otel()` of `hinojs/otel` gives an application traces and metrics: a span for each request, job,
scheduled run and event listener, durations as histograms, how many jobs wait, and the trace's id in
every log line.
Hino uses the OpenTelemetry API only. The SDK, which sends all this somewhere, is yours.

```ts
import { createApp } from 'hinojs'
import { otel } from 'hinojs/otel'
import { queues } from 'hinojs/queue'

const app = await createApp({ controllers, plugins: [otel(), queues()] })
```

A request that adds a job is then one trace, also when another process runs the job:

```text
POST /orders/:order/pay          server
├─ charge card                   a span of the application's own
└─ send receipts                 producer
   └─ process receipts           consumer
```

Without an SDK in the process, all of it does nothing, so `otel()` can stay in the list in
development and in tests. When a part of the SDK throws, such as a sampler of yours, the request
or the job goes on without its span, and the error is in OpenTelemetry's own log (`diag`).

## Setup on Node

```powershell
pnpm add @opentelemetry/api @opentelemetry/sdk-node @opentelemetry/instrumentation-undici
```

The SDK is started in a file of its own, `src/telemetry.ts`:

```ts
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici'
import { NodeSDK } from '@opentelemetry/sdk-node'

const sdk = new NodeSDK({
  serviceName: 'shop',
  instrumentations: [new UndiciInstrumentation()], // a span for each fetch(), and the trace goes along
})
sdk.start()

// Once the server has closed nothing is left to run, and what was not sent yet is sent.
process.once('beforeExit', () => {
  sdk.shutdown().catch((error) => console.error('Telemetry was not sent', error))
})
```

Load it in front of the application, compiled like the rest:

```powershell
node --import ./dist/telemetry.js dist/main.js
```

- **It must run before `createApp`.** A tracer finds an SDK that starts later, and a meter does
  not: the metrics would be missing.
- **Where it sends** is in the environment: `OTEL_EXPORTER_OTLP_ENDPOINT`, by default a
  collector on `http://localhost:4318`. `OTEL_TRACES_EXPORTER=console` and
  `OTEL_METRICS_EXPORTER=console` print to the terminal.
- **The end.** [`listen()`](lifecycle.md#serving-on-node) finishes requests and jobs after a
  signal and then lets the process end, so `beforeExit` comes after the last span. A crash, or a
  process that is killed first, loses what was not sent.
- **When the collector does not answer,** the shutdown tries again for up to 10 seconds, and only
  then does the process end. Give the orchestrator that much more time, or lower it with
  `OTEL_EXPORTER_OTLP_TIMEOUT`, in milliseconds. Without the `catch` the process would then
  end with exit code 1. On a machine without a collector, `OTEL_SDK_DISABLED=true` turns the
  SDK off.
- An instrumentation that patches a package, such as the one for `pg`, needs a loader hook in
  an application of ES modules: see
  [OpenTelemetry's page about it](https://github.com/open-telemetry/opentelemetry-js/blob/main/doc/esm-support.md).
  The one for `fetch()` above does not.

## Requests

The span is named by the method and the route's pattern, `GET /users/:id`, and never by the
path. It covers everything Hino does for the request: middleware, guards, validation, the
handler, and `onRequestEnd`. It is the active span there, so your own spans and those of
instrumented clients are its children.

| | |
|---|---|
| No route matches | the name is the method alone, `GET`, and there is no `http.route` |
| A plain Hono route, a router in `mount` | its pattern, `/auth/*`. A plain `all()` with a `*` has none, because Hono does not tell it from middleware |
| A status of 500 and above | the span is an error. `error.type` is the class of what was thrown, or the status |
| 4xx, a guard that refuses | no error: the server did what it should |
| `traceparent` in the request | the span continues that trace. Anyone can send the header, and with the SDK's default sampler it also decides whether the trace is kept |
| An [`@Sse()`](streaming.md) stream | the span ends with the stream. One that fails is an error, a client that leaves is not |
| A [WebSocket](websockets.md) | the span is that of the upgrade, with the status 101. Each message has a span in a trace of its own, `socket.message /chat/:room say`: the connection may be hours old |
| A `Response` with a stream of your own | the span ends when the handler has returned it |
| A tool call over [MCP](mcp.md) | a span inside that of the request to `/mcp`, of the kind internal. It is not counted as a request |
| A query over [GraphQL](graphql.md) | the span has `graphql.operation.type` and `graphql.operation.name`, and is named `POST /graphql` like any route |

**With `@opentelemetry/instrumentation-http`** there is a server span before the request
reaches Hino. Hino then starts none: it gives that span the route's name and `http.route`, and
leaves its end, its status and the metric to the instrumentation. You do not need it for the
requests that Hino answers. It also records the path and the query string, which Hino does not.

### What a request brings along

`traceparent` and `baggage` are headers, and anyone can send them. `trustCaller` says what is taken:

| `otel({ trustCaller })` | the trace and whether it is recorded | `baggage` |
|---|---|---|
| not given | taken | dropped |
| `true` | taken | taken, and sent on to every service the app calls |
| `false` | a trace of its own; your sampler decides | dropped |

The default keeps one trace over your services and the gateway in front of them. An app that
clients reach directly should have `false`: they could otherwise have every request recorded, or
none of theirs, and choose the `trace_id` in your log. A function decides for each request:
`trustCaller: (c) => c.req.header('x-gateway-key') === key`. Where
`@opentelemetry/instrumentation-http` starts the span, it has taken the trace before the app is
asked, so only the baggage is decided here. Baggage that the app sets itself while it answers is
kept.

### A span of your own

```ts
import { trace } from '@opentelemetry/api'

const tracer = trace.getTracer('shop')

@Injectable()
class Prices {
  load(id: string) {
    return tracer.startActiveSpan('load prices', async (span) => {
      try {
        return await fetchPrices(id)
      } finally {
        span.end()
      }
    })
  }
}
```

`trace.getActiveSpan()?.setAttribute('shop.plan', 'pro')` adds to the span that Hino made.

### Leaving requests out

The route is known when the span starts, so a sampler can decide by it. The spans under a
request that is left out are left out too. The metrics still count it. This needs one more
package, `pnpm add @opentelemetry/sdk-trace`.

```ts
import { NodeSDK } from '@opentelemetry/sdk-node'
import { ParentBasedSampler, SamplingDecision } from '@opentelemetry/sdk-trace'

const sdk = new NodeSDK({
  sampler: new ParentBasedSampler({
    root: {
      shouldSample: (_context, _traceId, _name, _kind, attributes) => ({
        decision:
          attributes['http.route'] === '/health'
            ? SamplingDecision.NOT_RECORD
            : SamplingDecision.RECORD_AND_SAMPLED,
      }),
      toString: () => 'without /health',
    },
  }),
})
```

## Jobs, schedules and events

| Work | Span | Its parent |
|---|---|---|
| `Queues.add()` | `send emails`, producer | whatever is active, such as the request |
| `@Consume()` | `process emails`, consumer, one for each attempt | the span that added the job. The trace travels beside the payload, and neither the consumer nor the schema sees it |
| `@Cron()`, `@Interval()`, `@Timeout()` | `cron cleanup`, with the job's name | none: a clock started it, so each run is a trace |
| `Scheduler.run(name)` | the same | what called it |
| `@OnEvent()` | `on user.created`, one for each listener | what emitted the event, because it runs as a part of that. A listener that nobody waits for may end after its parent |
| the same, for a `broadcast` of another instance | the same | none: the message does not carry the trace |
| `Outbox.add()` | `send receipts`, producer, when it is called | whatever is active. The job goes on with this trace, whichever process sends it |
| `Outbox.emit()`, `Outbox.broadcast()` | `event.emit order.placed` when it is called, then `on order.placed` for each listener | whatever is active, and the listener's is the first of the two |

- Each attempt of a [`retry()`](resilience.md#in-the-trace) of `hinojs/resilience` is a span, `attempt bank rates`,
  and a circuit breaker that opens or closes is an event of the active span.
- A consumer that throws, a job and a listener that fail are errors, with `error.type`.
- With `bullmq()` the trace is in BullMQ's own field for it, `telemetry` in the job's options. A
  job that an older version stored has none and starts a trace. Do not give BullMQ a
  `telemetry` option of its own as well: each job would have two spans.
- A job carries the trace alone. The `baggage` that came with a request, which a client may have
  written, is there in the request and does not go into the queue.
- An [adapter of your own](queues.md#your-own) carries the trace when it stores `headers`.

## Metrics

| Histogram, in seconds | Attributes |
|---|---|
| `http.server.request.duration` | `http.request.method`, `http.route`, `http.response.status_code`, `url.scheme`, `error.type` |
| `messaging.process.duration` | `messaging.destination.name` (the queue), `messaging.system.name`, `messaging.operation.name`, `error.type` |
| `hino.schedule.run.duration` | `hino.schedule.name`, `error.type` |

A histogram has the count as well: requests by route, and failures as the points that have an
`error.type`. For a queue that counts attempts, not jobs. No attribute has a path, an id or
anything of a user, so the number of time series stays small. An `@Sse()` stream counts with
the time it was open.

### What waits

| Gauge | Attributes |
|---|---|
| `hino.queue.job.count` | `messaging.destination.name` (the queue), `messaging.system.name`, `hino.queue.job.state`: `waiting`, `delayed`, `active` or `failed` |
| `hino.outbox.message.count` | `hino.outbox.message.kind`: `job`, `emit` or `broadcast` |
| `hino.outbox.message.oldest_age`, in seconds | the same. 0 when none waits |

- **`waiting`** could run now and has no consumer yet. **`delayed`** waits for its `delay` or for the next
  try. **`failed`** has used up its attempts: `bullmq()` keeps the last 1000 (`keepFailed`), so it is no
  count of all failures.
- **The outbox** counts what is not sent yet, without what was
  [given up](outbox.md#giving-up). The count stops at 10,000 for each kind, so that it costs the same when a
  million wait. The age tells a relay or a queue that is stuck. With more than 10,000 messages that
  were tried before, the oldest may be older than it says.
- Redis and the database are asked each time the metrics are collected, by default once a minute.
  Without `otel()` or without an SDK nobody asks.
- **When the store does not answer** in two seconds, the export goes on without it, and one line in the
  log says so. The SDK for JavaScript then sends the last number again, with OTLP and with Prometheus. So during
  an outage these gauges stand still: have an alert on Redis and the database themselves.

**Every process that has a consumer reports its queue, and every instance the outbox.** They look at the
same Redis and the same table, so each of them has the whole number. Take the largest, and never the sum: with
five workers a sum is five times too much. There is no option that picks one process to report, because
that process could be the one that is down. A web process that only adds jobs reports no queue. Two
apps in one process report the larger number, for the same reason. In PromQL:

```text
max by (messaging_destination_name, hino_queue_job_state) (hino_queue_job_count)
max by (job, hino_outbox_message_kind) (hino_outbox_message_oldest_age_seconds) > 300
```

- **`job`** is Prometheus's label for the service. The outbox needs it, because each service has a table of its own
  and one would hide the other. Queues need it when two services have one of the same name in different
  Redis servers.
- **The name of the age** depends on the way to Prometheus. Over OTLP, straight to Prometheus or through a
  collector, the unit is added by default: `hino_outbox_message_oldest_age_seconds`. The exporter for
  JavaScript, `@opentelemetry/exporter-prometheus`, adds none: `hino_outbox_message_oldest_age`. An alert on the
  wrong name never fires, so look the name up first. The two counts have the same name either way.
- **The queue in memory** is another matter: there each process has its own jobs, and the sum over the
  processes is right.

### Scaling the workers

What waits together with what runs, divided by the `concurrency` of the consumer, is the number of
workers. Without the `active` ones a worker would be taken away as soon as it has emptied the queue, in
the middle of its jobs. [KEDA](https://keda.sh/docs/latest/scalers/prometheus/) asks Prometheus and does
the division:

```yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata:
  name: worker
spec:
  scaleTargetRef:
    name: worker # the Deployment of the workers
  minReplicaCount: 1
  maxReplicaCount: 20
  triggers:
    - type: prometheus
      metadata:
        serverAddress: http://prometheus:9090
        query: >-
          sum(max by (hino_queue_job_state) (hino_queue_job_count{
          messaging_destination_name="emails", hino_queue_job_state=~"waiting|active"}))
        threshold: '5' # the concurrency of the consumer
```

- **Keep at least one worker.** The workers report the queue, so with none of them nobody does, and
  nothing would start the first.
- A number is as old as the last export. `OTEL_METRIC_EXPORT_INTERVAL=15000`, in milliseconds, exports four
  times a minute.
- A worker that has gone may count for some minutes more, until Prometheus drops its series. That delays
  scaling down, and never scaling up.

## Logs

Each line that the app's logger writes inside a span has `trace_id` and `span_id`: your own
lines, the access log, and Hino's lines about errors and failed jobs.

```json
{"level":"info","time":"2026-12-25T14:05:48.017Z","message":"Receipt sent","trace_id":"699b311fa67c39f59c51f39b8f88009f","span_id":"45445b1acc4edd40","order":"42"}
```

It works with a [logger of your own](lifecycle.md#logging) too. `inject(Logger)` is then a
`Logger` around it, so methods that you added to a class of yours are not on it.

## What is not in a span

By default a span has no path, query string, header, body, address or user id, and an error
is there by its class alone: the message of a database error often has the row's values in
it. The log line has the error, and the same `trace_id`.

- `otel({ clientAddress: true })` adds `client.address`. Behind a proxy it needs
  [`trustProxy`](rate-limiting.md#the-clients-address).
- To have errors with message and stack in the trace, record them where they pass:
  `mapError: (error) => void trace.getActiveSpan()?.recordException(error as Error)`.
- The id of a job is in its consumer's span, as `messaging.message.id`. Keep that in mind when
  you choose [job ids](queues.md#options) yourself.

## Names

Names and attributes follow OpenTelemetry's semantic conventions, version 1.46.0. Those for
HTTP and `error.type` are stable. Everything that starts with `messaging` is still in
development there and may be renamed, in a minor version of Hino, and `hino.*` is Hino's own.
One attribute that the conventions require is missing on purpose: `url.path`.

## Testing

Tests need no SDK. To look at the spans, register one that keeps them in memory, as the test
of the [opentelemetry example](../examples/opentelemetry/app.ts) does. The example has a
payment with a span of its own and a job that belongs to the same trace.

All the examples are described in [Examples](examples.md).
