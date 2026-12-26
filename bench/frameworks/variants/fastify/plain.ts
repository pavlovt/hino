// The routes that both groups have.
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import type { FastifyInstance, onRequestHookHandler } from 'fastify'
import {
  EXPORT_TYPE,
  exportRows,
  HELLO,
  LAYERS,
  RESOURCES,
  ROWS,
  resourceAnswer,
  TEXT,
} from '../../shared/data.js'
import type { Running } from '../../shared/run.js'

declare module 'fastify' {
  interface FastifyRequest {
    layers: number
  }
}

// Fastify has hooks where others have middleware.
const layer: onRequestHookHandler = (request, _reply, done) => {
  request.layers++
  done()
}

/** What the variant with JSON Schema adds: a schema for each answer. */
export type Answers = Partial<Record<'json' | 'hello' | 'rows' | 'layers' | 'resource' | 'file', object>>

export function plainRoutes(app: FastifyInstance, answers: Answers = {}): void {
  app.decorateRequest('layers', 0)
  app.get('/text', () => TEXT)
  app.get('/json', { schema: answers.json }, () => HELLO)
  app.get<{ Params: { name: string } }>('/hello/:name', { schema: answers.hello }, ({ params }) => ({
    message: `Hello, ${params.name}`,
  }))
  app.get('/rows', { schema: answers.rows }, () => ROWS)
  app.get('/export', (_request, reply) => reply.type(EXPORT_TYPE).send(Readable.from(exportRows())))
  app.get(
    '/layers',
    { schema: answers.layers, onRequest: Array.from({ length: LAYERS }, () => layer) },
    ({ layers }) => ({ layers }),
  )
}

/** The 200 routes. They go last. */
export function resourceRoutes(app: FastifyInstance, answers: Answers = {}): void {
  const options = { schema: answers.resource }
  type ById = { Params: { id: string } }
  for (const name of RESOURCES) {
    app.get(`/${name}`, options, () => resourceAnswer(name))
    app.post(`/${name}`, options, (_request, reply) => reply.code(201).send(resourceAnswer(name)))
    app.put<ById>(`/${name}/:id`, options, ({ params }) => resourceAnswer(name, params.id))
    app.delete<ById>(`/${name}/:id`, options, ({ params }) => resourceAnswer(name, params.id))
    app.get<ById>(`/${name}/:id`, options, ({ params }) => resourceAnswer(name, params.id))
  }
}

export async function listen(app: FastifyInstance): Promise<Running> {
  await app.listen({ port: 0, host: '127.0.0.1' })
  return { port: (app.server.address() as AddressInfo).port, close: () => app.close() }
}
