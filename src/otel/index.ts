// OpenTelemetry: traces, metrics and the trace's id in the log. Only the API is used here. The
// application brings the SDK; without one every call below does nothing.
import {
  type Attributes,
  context,
  createContextKey,
  createNoopMeter,
  diag,
  type Histogram,
  metrics,
  type Context as OtelContext,
  ProxyTracerProvider,
  propagation,
  ROOT_CONTEXT,
  type Span,
  SpanKind,
  SpanStatusCode,
  type TextMapGetter,
  trace,
} from '@opentelemetry/api'
import type { Context, Next } from 'hono'
import type { App, Plugin } from '../app.js'
import { clientAddress } from '../http/client-address.js'
import { sentStatus } from '../http/socket.js'
import { OPERATION } from '../operation.js'
import { type CallWatcher, watchCalls } from '../resilience/watch.js'
import type { Work } from '../work.js'
import { reportBacklogs } from './backlogs.js'

// The names are those of the semantic conventions 1.46.0. The HTTP ones and `error.type` are
// stable there; everything under `messaging` is in development and may still be renamed.

export interface OtelOptions {
  /**
   * Put the client's address in the request's span, as `client.address`. Default `false`: it is
   * personal data. Behind a proxy it needs `createApp({ trustProxy })`.
   */
  clientAddress?: boolean
  /**
   * What a request may bring along in its headers: the trace it is a part of (`traceparent`), with
   * whether that is recorded, and `baggage`, which goes on to every service that the app calls.
   * By default the trace is taken over and the baggage dropped. `true` takes both, for an app that
   * only services of your own can reach. `false` takes neither and begins a trace of its own, for
   * one that anybody can call without a gateway in between. A function decides for each request.
   */
  trustCaller?: boolean | ((c: Context) => boolean)
}

const SCOPE = 'hinojs'

/** Set in the context of a request that has its span. */
const IN_REQUEST = createContextKey('hino.request')

/** The methods that the conventions know. Any other is `_OTHER`, as a client may send any word. */
const METHODS = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'DELETE',
  'CONNECT',
  'OPTIONS',
  'TRACE',
  'PATCH',
  'QUERY',
])

/** The buckets, in seconds, that the conventions ask for. */
const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10]

const REQUEST_HEADERS: TextMapGetter<Context> = {
  get: (c, name) => c.req.header(name),
  keys: (c) => [...c.req.raw.headers.keys()],
}

/** The class of an error. Never its message, which may have a value of the user's in it. */
function errorType(error: unknown): string {
  if (!(error instanceof Error)) return '_OTHER'
  return error.name === 'Error' ? error.constructor.name : error.name
}

/**
 * Runs a call into OpenTelemetry, where samplers, processors and propagators of others run too.
 * What fails there is told to OpenTelemetry's own log. The application's work is never in here:
 * it would run twice.
 */
function safely<T>(action: () => T): T | undefined {
  try {
    return action()
  } catch (error) {
    diag.error('hinojs/otel: a call into OpenTelemetry failed', error)
    return undefined
  }
}

const NO_TRACES = new ProxyTracerProvider().getDelegate()

/** Whether nobody has registered anything that would trace, or carry a trace on. */
function untraced(): boolean {
  const provider = trace.getTracerProvider()
  return (
    provider instanceof ProxyTracerProvider &&
    provider.getDelegate() === NO_TRACES &&
    propagation.fields().length === 0
  )
}

function fail(span: Span, type: string): void {
  // No description and no exception event, for the same reason. The log line has the error.
  span.setStatus({ code: SpanStatusCode.ERROR })
  span.setAttribute('error.type', type)
}

/**
 * Says on the span of a request to `hinojs/graphql` which operation it was. The names are those of the
 * conventions, where they are in development.
 */
function setOperation(c: Context, span: Span): void {
  const operation = OPERATION.find(c)
  if (!operation) return
  span.setAttribute('graphql.operation.type', operation.type)
  if (operation.name !== undefined) span.setAttribute('graphql.operation.name', operation.name)
}

/**
 * What `@opentelemetry/instrumentation-http` leaves in the context for frameworks: its span, and
 * a place for the route, which its own metric then has. The key is that of `getRPCMetadata()` in
 * `@opentelemetry/core`; `createContextKey` gives the same key for the same text.
 */
const RPC_METADATA = createContextKey('OpenTelemetry SDK Context Key RPC_METADATA')
interface RpcMetadata {
  type?: unknown
  span?: Span
  route?: string
}

/** The metadata of a server span that something in front of the app has started for the request. */
function startedOutside(active: OtelContext): RpcMetadata | undefined {
  const metadata = active.getValue(RPC_METADATA) as RpcMetadata | undefined
  if (metadata?.type === 'http' && metadata.span) return metadata
  // Another instrumentation: the SDK's spans say their kind, though the API has no field for it.
  const span = trace.getSpan(active) as (Span & { kind?: SpanKind }) | undefined
  return span?.kind === SpanKind.SERVER ? { span } : undefined
}

/** The kind, name and attributes of a span for work outside a request. */
function describe({ kind, name, details = {} }: Work): {
  kind: SpanKind
  name: string
  attributes: Attributes
} {
  switch (kind) {
    case 'queue.add':
    case 'queue.job': {
      const adding = kind === 'queue.add'
      const operation = adding ? 'send' : 'process'
      return {
        kind: adding ? SpanKind.PRODUCER : SpanKind.CONSUMER,
        name: `${operation} ${name}`,
        attributes: {
          'messaging.system.name': details.system,
          'messaging.destination.name': name,
          'messaging.operation.name': operation,
          'messaging.operation.type': operation,
          ...(adding ? {} : { 'messaging.message.id': details.id, 'hino.job.attempt': details.attempt }),
        },
      }
    }
    case 'schedule.run':
      return {
        kind: SpanKind.INTERNAL,
        name: `${details.type} ${name}`,
        attributes: { 'hino.schedule.name': name },
      }
    case 'event.listener':
      return {
        kind: SpanKind.INTERNAL,
        name: `on ${name}`,
        attributes: { 'hino.event.name': name, 'code.function.name': details.listener || undefined },
      }
    default:
      return { kind: SpanKind.INTERNAL, name: `${kind} ${name}`, attributes: {} }
  }
}

/**
 * Traces and metrics through OpenTelemetry: `createApp({ plugins: [otel()] })`, in a process that
 * has started an OpenTelemetry SDK. A span for each request, job, scheduled run and listener,
 * the trace carried from the request that adds a job to its consumer, and `trace_id` and
 * `span_id` in the log. Needs `@opentelemetry/api`.
 */
export function otel(options: OtelOptions = {}): Plugin {
  // Until an SDK is there it is a stand-in, which finds the SDK later. Meters have none, so
  // the instruments are made when an app boots.
  const tracer = trace.getTracer(SCOPE)
  let requests: Histogram | undefined
  let jobs: Histogram | undefined
  let runs: Histogram | undefined
  let measuring = false
  /** What ends the gauges of each app. */
  const gauges = new WeakMap<App, () => void>()
  /** What ends the watch over the calls of `hinojs/resilience`, for each app. */
  const watches = new WeakMap<App, () => void>()
  /** Without an SDK the work just runs. Asked each time, since one may start later. */
  const idle = (active: OtelContext) => !measuring && active === ROOT_CONTEXT && untraced()

  const { trustCaller } = options
  const trusts = (c: Context) => (typeof trustCaller === 'function' ? trustCaller(c) === true : trustCaller)

  /** The context that a request goes on with, from its headers. */
  const from = (c: Context, active: OtelContext): OtelContext => {
    const trusted = trusts(c)
    if (trusted === false) return active
    const extracted = propagation.extract(active, c, REQUEST_HEADERS)
    if (trusted) return extracted
    // What the process itself has put there stays.
    const own = propagation.getBaggage(active)
    return own ? propagation.setBaggage(extracted, own) : propagation.deleteBaggage(extracted)
  }

  /** Starts the span of a request. */
  const begin = (c: Context, app: App, active: OtelContext) => {
    // A request that the app makes to itself while it answers another, as for a tool call of
    // `hinojs/mcp`, is a step of that one: no server received it.
    const nested = active.getValue(IN_REQUEST) === true
    const known = METHODS.has(c.req.method)
    const route = app.routePattern(c)
    const labels: Attributes = {
      'http.request.method': known ? c.req.method : '_OTHER',
      'url.scheme': c.req.url.startsWith('https:') ? 'https' : 'http',
      ...(route === undefined ? {} : { 'http.route': route }),
    }
    const address = options.clientAddress ? clientAddress(c) : undefined
    const method = known ? c.req.method : 'HTTP'
    const parent = (!nested && safely(() => from(c, active))) || active
    const start = performance.now()
    const span = tracer.startSpan(
      route === undefined ? method : `${method} ${route}`,
      {
        kind: nested ? SpanKind.INTERNAL : SpanKind.SERVER,
        attributes: address === undefined ? labels : { ...labels, 'client.address': address },
      },
      parent,
    )
    const inside = trace.setSpan(parent, span).setValue(IN_REQUEST, true)

    const end = (status: number | undefined, failure: string | undefined) => {
      if (status !== undefined) labels['http.response.status_code'] = status
      if (failure !== undefined) labels['error.type'] = failure
      safely(() => {
        setOperation(c, span)
        if (status !== undefined) span.setAttribute('http.response.status_code', status)
        if (failure !== undefined) fail(span, failure)
      })
      safely(() => span.end())
      if (!nested) safely(() => requests?.record((performance.now() - start) / 1000, labels, inside))
    }
    return { inside, end }
  }

  /** Runs a request in a span of its own. */
  const traced = async (c: Context, next: Next, app: App, active: OtelContext): Promise<void> => {
    const begun = safely(() => begin(c, app, active))
    if (!begun) return next()
    const { inside, end } = begun
    try {
      await context.with(inside, next)
    } catch (error) {
      // Hono turns what is thrown into a response, so this is an error handler that failed.
      end(undefined, errorType(error))
      throw error
    }
    // Nothing has answered: Hono makes that a 500 further out. Reading `c.res` would make an answer.
    const status = c.finalized ? sentStatus(c) : 500
    // A 4xx is the client's mistake, and no error of the server.
    const failure = status >= 500 ? (c.error ? errorType(c.error) : String(status)) : undefined
    app.whenRequestEnds(c, (error) => end(status, error === undefined ? failure : errorType(error)))
  }

  const calls: CallWatcher = {
    async attempt<T>(name: string, attempt: number, run: () => Promise<T>): Promise<T> {
      const active = context.active()
      if (idle(active)) return run()
      const span = safely(() =>
        tracer.startSpan(
          `attempt ${name}`,
          { kind: SpanKind.INTERNAL, attributes: { 'hino.retry.name': name, 'hino.retry.attempt': attempt } },
          active,
        ),
      )
      if (!span) return run()
      try {
        return await context.with(trace.setSpan(active, span), run)
      } catch (error) {
        safely(() => fail(span, errorType(error)))
        throw error
      } finally {
        safely(() => span.end())
      }
    },
    circuit(name, state) {
      const attributes = { 'hino.circuit.name': name, 'hino.circuit.state': state }
      safely(() => trace.getActiveSpan()?.addEvent('hino.circuit', attributes))
    },
  }

  return {
    name: 'otel',
    readsAddress: options.clientAddress === true,
    setup(app) {
      watches.set(app, watchCalls(calls))
      safely(() => {
        const meter = metrics.getMeter(SCOPE)
        measuring = meter !== createNoopMeter()
        const seconds = { unit: 's', advice: { explicitBucketBoundaries: BUCKETS } }
        requests = meter.createHistogram('http.server.request.duration', {
          ...seconds,
          description: 'Duration of HTTP server requests.',
        })
        jobs = meter.createHistogram('messaging.process.duration', {
          ...seconds,
          description: 'Duration of processing operation.',
        })
        runs = meter.createHistogram('hino.schedule.run.duration', {
          ...seconds,
          description: 'Duration of a run of a scheduled job.',
        })
        if (measuring) gauges.set(app, reportBacklogs(meter, app))
      })
    },

    stop(app) {
      watches.get(app)?.()
      safely(() => gauges.get(app)?.())
    },

    aroundRequest(c, next, app) {
      const active = context.active()
      if (idle(active)) return next()
      const outside = active.getValue(IN_REQUEST) === true ? undefined : startedOutside(active)
      if (!outside) return traced(c, next, app, active)
      // Whoever started that span ends it, and counts the request. It lacks only the route.
      safely(() => {
        const route = app.routePattern(c)
        if (route === undefined) return
        outside.route = route
        outside.span?.setAttribute('http.route', route)
        outside.span?.updateName(`${METHODS.has(c.req.method) ? c.req.method : 'HTTP'} ${route}`)
      })
      // It has read the headers too, and the baggage in them is no more to be trusted here.
      const kept = safely(() => trusts(c)) === true ? active : propagation.deleteBaggage(active)
      const { span } = outside
      return context.with(kept.setValue(IN_REQUEST, true), next).then(() => {
        if (span) safely(() => setOperation(c, span))
      })
    },

    async aroundWork(work, run) {
      if (idle(context.active())) return run()
      // What a timer or a message started has nothing to do with the span that happens to be
      // active. A job goes on with the trace that its producer wrote into the headers.
      const parent = work.detached
        ? (safely(() => propagation.extract(ROOT_CONTEXT, work.headers ?? {})) ?? ROOT_CONTEXT)
        : context.active()
      const start = performance.now()
      const span = safely(() => {
        const { name, ...settings } = describe(work)
        return tracer.startSpan(name, settings, parent)
      })
      if (!span) return run()
      const inside = trace.setSpan(parent, span)
      const { headers } = work
      if (headers && !work.detached) {
        // The trace alone. Baggage may have come from a client, and a job is kept.
        safely(() => propagation.inject(propagation.deleteBaggage(inside), headers))
      }
      let failure: string | undefined
      try {
        return await context.with(inside, run)
      } catch (error) {
        failure = errorType(error)
        throw error
      } finally {
        const type = failure
        if (type !== undefined) safely(() => fail(span, type))
        safely(() => span.end())
        const seconds = (performance.now() - start) / 1000
        const error = type === undefined ? {} : { 'error.type': type }
        if (work.kind === 'queue.job') {
          const labels = {
            'messaging.system.name': work.details?.system,
            'messaging.destination.name': work.name,
            'messaging.operation.name': 'process',
          }
          safely(() => jobs?.record(seconds, { ...labels, ...error }, inside))
        } else if (work.kind === 'schedule.run') {
          safely(() => runs?.record(seconds, { 'hino.schedule.name': work.name, ...error }, inside))
        }
      }
    },

    logFields() {
      const span = trace.getActiveSpan()?.spanContext()
      return span && trace.isSpanContextValid(span)
        ? { trace_id: span.traceId, span_id: span.spanId }
        : undefined
    },
  }
}
