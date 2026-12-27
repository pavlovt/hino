// The operation of a request to `hinojs/graphql`, on the span of the request.
import { context, SpanKind, trace } from '@opentelemetry/api'
import { buildSchema } from 'graphql'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { graphql } from '../../src/graphql/index.js'
import { createApp, Injectable } from '../../src/index.js'
import { otel } from '../../src/otel/index.js'
import { startSdk } from './sdk.js'

let sdk: ReturnType<typeof startSdk>
beforeEach(() => {
  sdk = startSdk()
})
afterEach(() => sdk.stop())

@Injectable()
class Resolvers {
  hello = () => 'Hello'
  rename = () => 'done'
}

const start = () =>
  createApp({
    logger: false,
    plugins: [
      otel(),
      graphql({
        schema: buildSchema('type Query { hello: String } type Mutation { rename: String }'),
        resolvers: [Resolvers],
      }),
    ],
  })
const body = (query: string) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ query }),
})

test('the type and the name of the operation are attributes, and not in the name of the span', async () => {
  const app = await start()
  await app.request('/graphql', body('query Greet { hello }'))
  expect(sdk.span('POST /graphql').attributes).toMatchObject({
    'graphql.operation.type': 'query',
    'graphql.operation.name': 'Greet',
    'http.route': '/graphql',
  })
})

test('without a name there is none, and without a query neither', async () => {
  const app = await start()
  await app.request('/graphql', body('mutation { rename }'))
  await app.request('/graphql', body('{'))
  const [mutation, broken] = sdk.spans().map((span) => span.attributes)
  expect(mutation!['graphql.operation.type']).toBe('mutation')
  expect(mutation).not.toHaveProperty(['graphql.operation.name'])
  expect(broken).not.toHaveProperty(['graphql.operation.type'])
})

test('the span that an instrumentation started gets them too', async () => {
  const app = await start()
  const span = trace.getTracer('http').startSpan('POST', { kind: SpanKind.SERVER })
  await context.with(trace.setSpan(context.active(), span), () =>
    app.request('/graphql', body('query Greet { hello }')),
  )
  span.end()
  expect(sdk.span('POST /graphql').attributes).toMatchObject({
    'graphql.operation.type': 'query',
    'graphql.operation.name': 'Greet',
  })
})
