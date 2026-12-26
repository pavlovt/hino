// What both validating variants of Fastify have: the errors, the guard, the files and the events.
import multipart from '@fastify/multipart'
import sse from '@fastify/sse'
import type {
  FastifyError,
  FastifyInstance,
  FastifyPluginAsync,
  FastifyReply,
  onRequestAsyncHookHandler,
} from 'fastify'
import { type Caller, callerOf } from '../../shared/caller.js'
import { Checksum } from '../../shared/checksum.js'
import {
  CHALLENGE,
  INVALID,
  type Issue,
  MALFORMED,
  noRoute,
  PROBLEM_TYPE,
  type Problem,
  problem,
  Refused,
  SIGN_IN,
  tooLarge,
} from '../../shared/errors.js'
import type { Feed } from '../../shared/feed.js'
import { BODY_LIMIT, UPLOAD_LIMIT } from '../../shared/limits.js'

declare module 'fastify' {
  interface FastifyRequest {
    caller: Caller | null
  }
}

/** A mistake that a schema cannot name. */
export class Invalid extends Error {
  constructor(readonly errors: Issue[]) {
    super(INVALID)
  }
}

const refuse = (reply: FastifyReply, document: Problem) =>
  reply.code(document.status).type(PROBLEM_TYPE).send(document)

const PARTS: Record<string, Issue['in']> = { body: 'body', querystring: 'query', params: 'params' }

function issues({ validation = [], validationContext = 'body' }: FastifyError): Issue[] {
  return validation.map(({ instancePath, message = '', params }) => ({
    in: PARTS[validationContext] ?? 'body',
    // Ajv reports a missing field at the object around it.
    path: [
      ...instancePath.split('/').slice(1),
      ...(params?.missingProperty ? [params.missingProperty] : []),
    ].join('.'),
    message,
  }))
}

export function errors(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) =>
    refuse(reply, problem(404, noRoute(request.method, request.url.split('?')[0]!))),
  )
  app.setErrorHandler((error: FastifyError | Refused | Invalid, _request, reply) => {
    if (error instanceof Refused) return refuse(reply, problem(error.status, error.message))
    if (error instanceof Invalid) return refuse(reply, problem(400, INVALID, error.errors))
    if (error.validation) return refuse(reply, problem(400, INVALID, issues(error)))
    if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return refuse(reply, problem(413, tooLarge(BODY_LIMIT)))
    if (error.code === 'FST_REQ_FILE_TOO_LARGE') return refuse(reply, problem(413, tooLarge(UPLOAD_LIMIT)))
    if (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY') return refuse(reply, problem(400, MALFORMED))
    return refuse(reply, problem(500))
  })
}

/** For the routes behind the guard. `onRequest` runs before the body is read. */
export const signedIn: onRequestAsyncHookHandler = async (request, reply) => {
  request.caller = await callerOf(request.headers.authorization)
  if (request.caller) return
  reply.header('www-authenticate', CHALLENGE)
  return refuse(reply, problem(401, SIGN_IN))
}
export const customerOf = ({ caller }: { caller: Caller | null }) => Number(caller!.sub)

export async function files(app: FastifyInstance, feed: Feed, answer?: object): Promise<void> {
  await app.register(multipart, { limits: { fileSize: UPLOAD_LIMIT, files: 1 } })
  // Its types are wrong for ES modules: they say that the plugin is `sse.default`, and that one is without the
  // wrapper that makes `reply.sse` known outside of it.
  await app.register(sse as unknown as FastifyPluginAsync)
  const upload = { bodyLimit: UPLOAD_LIMIT, schema: answer }

  app.post('/files', upload, async (request, reply) => {
    const file = await request.file()
    if (!file) throw new Refused(400, 'There is no file')
    const sum = new Checksum()
    sum.add(await file.toBuffer()) // throws for a file over the limit
    return reply.code(201).send(sum.of(file.filename))
  })
  app.post('/files/stream', upload, async (request, reply) => {
    const file = await request.file()
    if (!file) throw new Refused(400, 'There is no file')
    const sum = new Checksum()
    for await (const chunk of file.file) sum.add(chunk)
    // A stream over the limit ends early and says so only here.
    if (file.file.truncated) return refuse(reply, problem(413, tooLarge(UPLOAD_LIMIT)))
    return reply.code(201).send(sum.of(file.filename))
  })
  app.get('/feed', { sse: 'only' }, async (_request, reply) => {
    const events = feed.subscribe()
    reply.sse.onClose(() => void events.return?.())
    await reply.sse.send(message(events))
  })
}

async function* message(events: ReturnType<Feed['subscribe']>) {
  for await (const { id, event, data } of events) yield { id: String(id), event, data }
}
