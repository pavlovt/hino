# Deployment

How to run an application on Node as containers: the image, Kubernetes, migrations, workers, and what
AWS and Azure add. The files are in the [deployment example](../examples/deployment/README.md), a small app
that runs as a server, as a worker and as a migration from one image.

**What was tried.** CI builds the image of the example and runs it: the probes, the user, and a `SIGTERM`
during a request and during a job. The manifests were tried by hand on a local cluster of one node with
[kind](https://kind.sigs.k8s.io) (Kubernetes 1.36):

- a rolling update under constant requests: none of 19,337 failed when each opened a connection. With
  connections that are kept, one of 12,941 did, cut as its server stopped
  ([Lifecycle](lifecycle.md#a-server-of-your-own)): let clients repeat a request that may be repeated;
- more and fewer pods under 9,858 requests: none failed. All 8,429 jobs of the three runs were done;
- a database that restarted and one that was gone: the pods were not ready, none was restarted, and all were
  ready again when it was back.

**Nothing was tried on a real cloud.** What this page says about AWS and Azure is from their documentation as
it was in December 2026, with a link to each page.

## The image

```dockerfile
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/dist ./dist
USER 1000:1000
EXPOSE 3000
CMD ["node", "dist/main.js"]
```

- **Two stages.** The compiler, the sources and the development dependencies stay in the first one.
- **`node` is process 1**, so it gets the `SIGTERM` itself. `CMD npm start` puts a shell and npm in front of
  it: the signal goes to them, and the app may be killed before its requests are finished. A list in brackets
  starts no shell.
- **Not root.** `1000` is the user `node` of the base image. Kubernetes checks `runAsNonRoot` by the
  number and refuses a name. The files belong to root, so the process cannot change them.
- **A `.dockerignore`** keeps `.env`, `.git` and your own `node_modules` out of the build.
- A package with native code may have no build for Alpine. Take `node:24-slim` then.
- With pnpm, copy `pnpm-lock.yaml` and `pnpm-workspace.yaml`, and use `pnpm install --frozen-lockfile` and
  `pnpm prune --prod`.

### A signal while the app starts

Linux gives process 1 no signal that it does not listen to. `listen()` listens once the app is made, so a
`SIGTERM` that comes before is lost: the app starts all the same, and is killed when its grace period is
over. A pod that is replaced as it starts, or a worker that waits for Redis, meets this. Listen from the
beginning until `listen()` does:

```ts
import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

const stop = () => process.exit(143) // 128 + 15, as for a process that SIGTERM ended
process.on('SIGTERM', stop)
await listen(await buildApp(), { port: 3000 })
process.off('SIGTERM', stop)
```

`runTask()` and `runCommands()` [listen from the start](tasks.md#how-it-ends). An init process in front of
`node`, such as `docker run --init`, solves it as well.

## A single-page app beside the API

One process can give the API and the built app of a browser framework (Vite, Angular). `serveApp()` of
`hinojs/node` adds that to every `GET` that no route answers:

```ts
import { createApp } from 'hinojs'
import { listen, serveApp } from 'hinojs/node'

const app = await createApp({ prefix: '/api', controllers: [] })
serveApp(app, { root: new URL('dist', import.meta.url) })
await listen(app, { port: 3000 })
```

| A request for | gets |
| --- | --- |
| a file of the folder | the file, with its content type. `cache-control: no-cache` |
| a file under `assets` | the same, to be kept for a year (`immutable`): its name has a hash of its content |
| any other address | `index.html`, `no-cache` |
| a path under `api` that has no route | `404` |
| a file that is not there, a dotfile (but `.well-known`), a link that leads out of the folder | `404` |

A file that is not there is a path under `assets`, or one that ends in an extension and does not ask for
`text/html`, so that a browser that opens `/people/john.doe` still gets the page. `HEAD` and `Range` are those of
`serveStatic()` of `@hono/node-server`, which it is made of; there is no `ETag`.

The options are `root`, the folder, `assets`, default `'/assets'`, and `api`, default `'/api'`, one path or
several. Angular puts the hashed files beside `index.html`: give it `assets: /^\/[^/]+\.(?:js|css)$/`.

It serves at the root of the host only, not under a base path. A build with Vite's `base: '/app/'` asks for
`/app/assets/…`, and the files are looked for under that whole path in the folder; the same is true of an app that
another Hono app mounts with `route('/app', app.hono)`. Keep `base` at `'/'`, or let a proxy take the prefix off.

Call it after every route of your own on `app.hono`: what is registered before it comes first. So an application
decides for some pages before they are served, and changes the response after `next()`:

```ts
import { createApp } from 'hinojs'
import { serveApp } from 'hinojs/node'

const app = await createApp({ controllers: [] })
// Your own check: of a session, or what the API says to this visitor.
const statusFor = async (request: Request): Promise<200 | 401 | 403> =>
  request.headers.has('cookie') ? 200 : 401

app.hono.get('/admin/*', async (c, next) => {
  const status = await statusFor(c.req.raw)
  if (status === 401) return c.redirect('/sign-in', 303)
  await next() // the page
  c.header('cache-control', 'private, no-store') // another visitor gets another status
  if (status === 403) c.res = new Response(c.res.body, { status, headers: c.res.headers })
})
serveApp(app, { root: 'dist' })
```

## Configuration

Read everything that differs between environments from environment variables, with
[`createConfig`](configuration.md): a variable that is missing stops the start, and the rolling update with
it, while the old version still serves. In Kubernetes the open settings are in a `ConfigMap` and the
secrets in a `Secret`, and `envFrom` gives both to the container. A process reads them once: after a
change, restart it (`kubectl rollout restart deployment/texts-web`).

## The end of a pod

When Kubernetes ends a pod it does two things at the same time: it takes the pod out of the service, and
sends `SIGTERM`. The first takes a moment to reach every node, and requests arrive until then. That is
what `shutdownDelay` is for ([Lifecycle](lifecycle.md#serving-on-node)). After
`terminationGracePeriodSeconds`, 30 by default, the process is killed as it stands. So this period must be
longer than everything the process may do:

| | Server in the example | Worker |
| --- | --- | --- |
| `shutdownDelay`: still serves, while the balancer learns of it | 5 s | 0 |
| `shutdownTimeout`: requests in flight | 10 s | 5 s |
| `closeTimeout`: jobs that run, connections, hooks | 10 s | 30 s |
| the [end of the telemetry](opentelemetry.md#setup-on-node), when no collector answers | 10 s | 10 s |
| `terminationGracePeriodSeconds`, at least the sum | 45 s | 50 s |

```ts
await listen(app, {
  port: 3000,
  keepAliveTimeout: 65_000,
  shutdownDelay: 5_000,
  shutdownTimeout: 10_000,
  closeTimeout: 10_000,
})
```

```yaml
spec:
  terminationGracePeriodSeconds: 45
```

These are limits. An app with nothing to finish ends right after `shutdownDelay`.

**When Redis is gone**, the queue waits for its connection as it closes, and `app.close()` does not end. The
limit then holds: once the first three times of the table have passed, `listen()` logs `Shutdown timed out;
exiting` and ends the process with code 1. In a trial that was after 25 seconds for the server of the example,
and after 35 for its worker, so both are gone within their grace period. What comes later in the shutdown is
left out: the hooks of the app, and the telemetry that was not sent yet. A worker that starts without Redis
ends after 10 seconds with the reason in its log, and Kubernetes starts it again until Redis is there.

## Probes

```yaml
readinessProbe:
  httpGet: { path: /health/ready, port: http }
  periodSeconds: 3
  timeoutSeconds: 3
  failureThreshold: 2
livenessProbe:
  httpGet: { path: /health/live, port: http }
  periodSeconds: 10
  timeoutSeconds: 3
  failureThreshold: 3
```

The two endpoints come from `health: { live: true, ready: true }`
([Liveness and readiness](lifecycle.md#liveness-and-readiness)). Never use `ready` for the liveness probe: a
database that is down would restart every pod, again and again. Kubernetes waits one second for an answer
unless `timeoutSeconds` says otherwise, and a health check may take five: make `health: { timeout }` the
shorter of the two, so that the answer says what is down.

### A database that all pods share

`ready` runs every `checkHealth()`. When the database is down, every pod is not ready, and all of them
leave the balancer **at once**. The caller then gets the error of the balancer, a refused connection or a
`503`, and none of yours.

- **Keep the check** when no route can answer without the database. The callers lose nothing, a new
  version that cannot reach its database is never rolled out, and a single pod that has lost its
  connection leaves the others to serve.
- **Leave it out** when part of the app works without it: pages from a cache, a public route, or an error
  page of your own. Leave out as well what only a few routes need, such as Redis for a cache or another
  service's API. Otherwise the outage of a small part is an outage of everything.

A check that is left out of the decision can still tell what it saw. It returns, where it would throw:

```ts
import { type HealthIndicator, Injectable } from 'hinojs'

@Injectable()
class SearchService implements HealthIndicator {
  async checkHealth() {
    // A detail in the answer, and still `up`: the app works without the search.
    return { reachable: await this.ping().catch(() => false) }
  }

  private async ping(): Promise<boolean> {
    return (await fetch('http://search:9200', { signal: AbortSignal.timeout(1_000) })).ok
  }
}
```

### When the database restarts

It closes its connections. The pool of `pg` reports that for each idle one as an `error` event, and an event
of that name without a listener ends a Node process: every pod at once. The class of
[`defineDatabase()`](repositories.md) listens and logs it. With a `drizzle()` of your own, add the listener
where you make the connection. The pool then connects again by itself:

```ts
import { drizzle } from 'drizzle-orm/node-postgres'

const db = drizzle(process.env.DATABASE_URL!)
db.$client.on('error', (error) => console.warn('Database connection lost', error.message))
```

Count the connections too. Each pod has a pool of its own, and a rolling update has more pods than usual:
`max` of the pool times all pods, servers and workers, must be less than `max_connections` of the server.

## Migrations

Apply them as a job of their own, before the new version starts, and stop there when the job fails:

```bash
job=$(kubectl create -f k8s/migrate.yaml -o name)
kubectl wait --for=condition=complete --timeout=5m "$job" &&
  kubectl apply -f k8s/web.yaml -f k8s/worker.yaml
```

`kubectl wait` does not see that a job failed: it ends with an error after the five minutes, and the `&&`
then keeps the old version running.

The job runs the image of the new version with another command, `node dist/migrate.js`. Drizzle Kit is a
development dependency and not in the image; the ORM applies the same files:

```ts
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'

const db = drizzle(process.env.DATABASE_URL!)
try {
  await migrate(db, { migrationsFolder: './migrations' })
} finally {
  await db.$client.end() // an error goes on from here, and makes the exit code 1
}
```

- **A connection of its own:** a `statement_timeout` that is right for requests would cut a long migration.
- **The old version still runs** while the job does, and for a while beside the new one. Add a column in one
  release, and drop or require one in a later release, when nothing uses the old shape.
- **Not in the start of the app**, and not in an init container of the server: every pod would try.
- **Going back** is a deployment of the old image. It works as long as the old version can use the new
  tables, by the same rule. The migrations stay.

## Workers

Run the consumers of a [queue](queues.md#bullmq) as a deployment of their own, from the same image. The
server lists no consumers and adds jobs, and the worker lists the consumers and has no routes but the probes:

```ts
export const options = { controllers: [TextController], providers: [Database], health }
export const workerOptions = { providers: [Database, Counter], health }
```

The number of workers then follows the queue and not the requests
([Scaling the workers](opentelemetry.md#scaling-the-workers), by [what waits](opentelemetry.md#what-waits)), a job that needs much memory cannot end a
server, and a worker may take longer to stop. After a `SIGTERM` it takes no new job and finishes those that
run, for up to `closeTimeout`. A job that is killed runs again on another worker, so write each consumer so
that a second run does no harm. Scheduled jobs belong in the worker as well: with several of them, use
[`{ lock: true }`](instances.md#a-cron-job-that-one-instance-runs).

## What the pods share

The default stores are in the memory of one process, which is wrong as soon as there are two.
[More than one instance](instances.md) says what each does then. Before the second pod, go through this list:

- [ ] the queue: [`bullmq()`](queues.md#bullmq)
- [ ] rate limits: [`redisStore(redis)`](rate-limiting.md#more-than-one-instance) of `hinojs/rate-limit`
- [ ] the cache: [`redisStore(redis)`](cache.md#more-than-one-instance) of `hinojs/cache`, or an events
      transport that tells the others what to drop
- [ ] locks: [`redisStore(redis)`](locks.md) of `hinojs/lock`
- [ ] idempotency keys: [`redisStore(redis)`](idempotency.md) of `hinojs/idempotency`
- [ ] scheduled jobs: [`redisLock(redis)`](instances.md#a-cron-job-that-one-instance-runs) and `{ lock: true }`
- [ ] events for every pod: [`redisTransport(redis)`](instances.md#an-event-for-every-instance) and `broadcast`
- [ ] WebSockets: [`sockets({ transport })`](websockets.md#more-than-one-instance)
- [ ] files: [S3](storage.md), and not the disk of a pod, which is gone with it

Set `maxmemory-policy noeviction` on that Redis: jobs, locks and keys must not be dropped when it is full.

## AWS and Azure

This is for containers. For AWS Lambda and Azure Functions see [runtimes](runtimes.md), and for
Cloudflare Workers see [Cloudflare Workers](cloudflare.md).

### The idle time of the balancer

A balancer for HTTP keeps connections to the app open and sends requests over them. When the app closes one
first, a request can be lost, and its caller gets a `502`. Make `keepAliveTimeout`
[longer than the idle time of the balancer](lifecycle.md#serving-on-node). Node's own is 5 seconds.

| In front of the app | Its idle time | `keepAliveTimeout` |
| --- | --- | --- |
| AWS Application Load Balancer | [60 seconds, up to 4000](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-load-balancer-attributes.html). The page asks for a longer one in the app | `65_000` |
| Azure Application Gateway | [120 seconds](https://learn.microsoft.com/en-us/azure/application-gateway/application-gateway-faq) for its clients. It reuses its connections to the app, and the page gives no time for those | `125_000`, to be longer than what is known |
| Azure Front Door | [90 seconds](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-faq) for its clients, and no time for the side of the app | `95_000`, for the same reason |
| AWS Network Load Balancer | [350 seconds](https://docs.aws.amazon.com/elasticloadbalancing/latest/network/update-idle-timeout.html) for TCP | shorter than that: see below |
| Azure Load Balancer | [4 minutes, up to 100](https://learn.microsoft.com/en-us/azure/load-balancer/load-balancer-tcp-idle-timeout) | shorter than that: see below |

The last two pass connections on and send no requests of their own, so what counts is whatever is behind
them: an ingress controller, or the clients. There the app should close an idle connection *before* the
balancer forgets it, and `65_000` does. With an ingress controller between the balancer and the app, the app
sees the connections of the controller: compare with its idle time.

### The client's address

[`trustProxy`](rate-limiting.md#the-clients-address) is the number of proxies that write `X-Forwarded-For`:

| In front of the app | `trustProxy` |
| --- | --- |
| Application Load Balancer | `1`. It [appends the client](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/x-forwarded-headers.html) by default. Leave the attribute `routing.http.xff_header_processing.mode` at `append`: with `preserve` the app would believe what a client wrote |
| Application Gateway | `1`. Its entries are [`IP:port`](https://learn.microsoft.com/en-us/azure/application-gateway/how-application-gateway-works), which Hino reads |
| Azure Container Apps | `1`. Its ingress [appends the client](https://learn.microsoft.com/en-us/azure/container-apps/ingress-overview) |
| Front Door | one more than without it: it [appends the client](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-http-headers-protocol). The app must then [refuse who comes past it](https://learn.microsoft.com/en-us/azure/frontdoor/origin-security) |
| Network Load Balancer | `0`: it writes no header. The app sees the client only with [client IP preservation](https://docs.aws.amazon.com/elasticloadbalancing/latest/network/edit-target-group-attributes.html), which is off by default for TCP and TLS targets that are given by address. Hino does not read the proxy protocol |

Add one for each proxy of your own behind them, such as an ingress controller that appends as well. A number
that is too high lets a client choose its address. Check it once: log `clientAddress(c)` for a request that you
send with an `X-Forwarded-For` of your own.

### How long a container may take to stop

- **Kubernetes behind an Application Load Balancer:** the balancer hears of an ending pod from its controller,
  which takes longer than inside the cluster. Raise `shutdownDelay`, and the grace period with it. For new
  pods, turn on the controller's [readiness gate](https://kubernetes-sigs.github.io/aws-load-balancer-controller/latest/deploy/pod_readiness_gate/):
  an old pod then stays until the balancer finds the new one healthy.
- **Amazon ECS** waits [`stopTimeout`](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task_definition_parameters.html):
  30 seconds by default, and at most 120 on Fargate. The times above add up to 35 for the server and
  45 for the worker, so set it for both.
- **Azure Container Apps** kills a container [30 seconds](https://learn.microsoft.com/en-us/azure/container-apps/application-lifecycle-management)
  after the `SIGTERM`. Make the times of the app fit into that.

### Redis

The connection is an address in `REDIS_URL`, with `rediss://` for TLS. What matters when you create the
service is whether it is a cluster:

- **Amazon ElastiCache** has [cluster mode](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Replication.Redis-RedisCluster.html)
  disabled, which is a single shard, or enabled. [ElastiCache Serverless](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/WhatIs.deployment.html)
  has it enabled always.
- **Azure Managed Redis** has [three policies](https://learn.microsoft.com/en-us/azure/redis/architecture):
  `OSS` is a cluster that the client must know. `Enterprise` looks like one server, with limits for commands
  over several keys. `Non-clustered` is one, up to 25 GB. The older Azure Cache for Redis
  [ends on 30 September 2028](https://learn.microsoft.com/en-us/azure/azure-cache-for-redis/retirement-faq).

What of Hino runs on a cluster is in [Redis Cluster](instances.md#redis-cluster).

### Secrets

Hino has no client for a store of secrets, because the platform gives them as environment variables:

- **ECS:** [Secrets Manager in the container definition](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/secrets-envvar-secrets-manager.html).
- **EKS:** the [Secrets Store CSI driver](https://docs.aws.amazon.com/eks/latest/userguide/manage-secrets.html)
  mounts them as files.
- **AKS:** the same driver for Key Vault, which can also [fill a `Secret` for environment variables](https://learn.microsoft.com/en-us/azure/aks/csi-secrets-store-configuration-options).
  The pod must be restarted to get a new value.
- **Azure Container Apps:** [secrets that refer to Key Vault](https://learn.microsoft.com/en-us/azure/container-apps/manage-secrets).

For files, give `createConfig` a [`source`](configuration.md#other-sources) that reads them.

### Metrics, traces and logs

Logs are JSON lines on the standard output, which every platform collects. Traces and metrics go from
[`otel()`](opentelemetry.md) over OTLP to an OpenTelemetry collector, whose address is
`OTEL_EXPORTER_OTLP_ENDPOINT`, and the collector sends them on. The app does not change with the platform:

- **Prometheus:** the collector has [exporters](https://opentelemetry.io/docs/collector/components/exporter/) for
  it, one that Prometheus reads and one that writes to it. Hino has no `/metrics` endpoint for that reason.
- **AWS:** its own build of the collector runs [beside the container on ECS](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/application-metrics-prometheus.html),
  and sends metrics to Amazon Managed Service for Prometheus.
- **Azure Monitor** [takes OTLP](https://learn.microsoft.com/en-us/azure/azure-monitor/containers/opentelemetry-protocol-ingestion)
  from a collector. Container Apps has [an agent of its own](https://learn.microsoft.com/en-us/azure/container-apps/opentelemetry-agents),
  which sends no metrics to Application Insights: give it another destination for those.

## Example

The [deployment example](../examples/deployment/README.md) has all the files of this page, and the commands to
try them on a local cluster.

All the examples are described in [Examples](examples.md).
