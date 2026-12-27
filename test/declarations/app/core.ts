// What the factories of the other entries return, exported without a type of its own.

import {
  createApp,
  createConfig,
  createContextKey,
  createDecorator,
  createMetaKey,
  createToken,
  Get,
  inject,
  parseConfig,
  reply,
  Sse,
  sse,
} from 'hinojs'
import { auth, callerKey, definePermissions, firstOf, signedInAs } from 'hinojs/auth'
import { jwtAuth, jwtAuthenticator } from 'hinojs/auth/jwt'
import { betterAuthPlugin, betterAuthToken, sessionKey } from 'hinojs/better-auth'
import { apiKeyOf, braceAuthPlugin, braceAuthToken, userKey } from 'hinojs/brace-auth'
import { braceml } from 'hinojs/braceml'
import { cache, memoryStore as cacheStore } from 'hinojs/cache'
import { createEvent, events, memoryTransport, OnEvent } from 'hinojs/events'
import { defineMessages, i18n } from 'hinojs/i18n'
import { idempotency, memoryStore as idempotencyStore } from 'hinojs/idempotency'
import { memoryStore as lockStore, locks } from 'hinojs/lock'
import { mail, memoryMail } from 'hinojs/mail'
import { smtp } from 'hinojs/mail/smtp'
import { mcp, Prompt, Resource, Tool, tools } from 'hinojs/mcp'
import { listen, websocket } from 'hinojs/node'
import { openapi } from 'hinojs/openapi'
import { otel } from 'hinojs/otel'
import { outbox, testOutbox } from 'hinojs/outbox'
import { Consume, createQueue, JobFailed, memoryQueue, queues } from 'hinojs/queue'
import { bullmq } from 'hinojs/queue/bullmq'
import { rateLimit, memoryStore as rateStore } from 'hinojs/rate-limit'
import { circuitBreaker, resilienceErrors, retry, timeout } from 'hinojs/resilience'
import { memoryLock, nodeScheduleAdapter, schedule } from 'hinojs/schedule'
import { diskStorage, memoryStorage, storage } from 'hinojs/storage'
import { s3Storage } from 'hinojs/storage/s3'
import { command, consoleCommand } from 'hinojs/tasks'
import { connect, createService, createTestApp, startService } from 'hinojs/testing'
import { uploadParts } from 'hinojs/upload'
import { decorators } from 'hinojs/vite'
import { webhookSignature } from 'hinojs/webhooks'
import { Socket, sockets } from 'hinojs/ws'
import type { Context } from 'hono'
import { z } from 'zod'

export const Env = createConfig(z.object({ PORT: z.coerce.number() }))
export const parsed = parseConfig(z.object({ NAME: z.string() }))
export const env = () => inject(Env)
export const lazyEnv = () => inject.lazy(Env)
export const Name = createToken<string>('name')
export const Named = createToken('named', { factory: () => ({ name: 'x' }) })
export const Meta = createMetaKey<number>('meta')
export const Key = createContextKey<{ id: string }>('user')
export const Audited = createDecorator<string>()
export const Flag = createDecorator<boolean>(Meta)
export const replied = reply(201, { id: '1' })
export const message = sse({ data: 'x' })
export const get = Get('/:id', { params: z.object({ id: z.string() }) })
export const stream = Sse()
export const application = createApp()

export const Created = createEvent<{ id: string }>('created')
export const onCreated = OnEvent(Created)
export const transport = memoryTransport()
export const eventsPlugin = events({ transport })

export const Emails = createQueue('emails', z.object({ to: z.string() }))
export const Untyped = createQueue<{ to: string }>('untyped')
export const consume = Consume(Emails)
export const failed = JobFailed
export const queue = memoryQueue()
export const queuesPlugin = queues({ adapter: queue })
export const bull = bullmq({ connection: {} })

export const greet = command({
  args: z.object({ name: z.string(), loud: z.boolean().optional() }),
  options: { loud: { type: 'boolean' } },
  positionals: ['name'],
  run: (args) => args.name,
})
export const plain = command({ run: () => 1 })
export const consoleTask = consoleCommand

export const Permissions = definePermissions<{ post: { actions: 'read' | 'write' } }>()
export const decide = Permissions.decide(() => true)
export const Caller = callerKey<{ id: string }>()
export const signedIn = signedInAs<{ id: string }>({ id: '1' })
export const authenticator = jwtAuthenticator({ secret: 'x', alg: 'HS256' })
export const either = firstOf(authenticator, jwtAuthenticator<{ key: string }>({ secret: 'y', alg: 'HS256' }))
export const authPlugin = auth({ authenticator: () => ({ authenticate: () => null }) } as never)
export const jwtPlugin = jwtAuth({ secret: 'x', alg: 'HS256' })

export const Better = betterAuthToken()
export const session = sessionKey()
export const betterPlugin = betterAuthPlugin({ auth: () => undefined as never })
export const Brace = braceAuthToken()
export const braceUser = userKey()
export const apiKey = (c: Context) => apiKeyOf(c)
export const bracePlugin = braceAuthPlugin({ auth: () => undefined as never })

export const messages = defineMessages('en', { hello: 'Hello {name}' }, { bg: { hello: 'Здравей {name}' } })
export const i18nPlugin = i18n(messages)

export const plugins = [
  braceml({ views: {} } as never),
  cache({ store: cacheStore() }),
  idempotency({ store: idempotencyStore(), caller: () => 'x' }),
  locks({ store: lockStore() }),
  rateLimit({ store: rateStore(), limit: 1, window: 1000 } as never),
  schedule({ lock: memoryLock() }),
  storage({ adapter: memoryStorage() }),
  mail({ transport: memoryMail() } as never),
  mcp({ name: 'app', version: '1' } as never),
  openapi({ info: { title: 'app', version: '1' } } as never),
  otel(),
  outbox({} as never),
  sockets(),
]
export const cached = cacheStore()
export const idempotencies = idempotencyStore()
export const locked = lockStore()
export const limited = rateStore()
export const mailbox = memoryMail()
export const sender = smtp({ url: 'smtp://localhost' })
export const disk = diskStorage('files')
export const s3 = s3Storage({ bucket: 'b' } as never)
export const clock = nodeScheduleAdapter()
export const lock = memoryLock()

export const tool = Tool({ description: 'x' } as never)
export const prompt = Prompt({ description: 'x' } as never)
export const resource = Resource({ uri: 'x://y' } as never)
export const listed = async () => tools(await application)
export const socket = Socket('/ws', { body: z.object({ text: z.string() }) })
export const signature = webhookSignature({ secret: 'x' } as never)
export const slow = timeout(10, async () => 1)
export const again = retry(async () => 'x', { attempts: 2 } as never)
export const breaker = circuitBreaker('payments')
export const refused = resilienceErrors()
export const viteDecorators = decorators()
export const parts = (c: Context) => uploadParts(c, { fileSize: 1 } as never)

export const listening = async () => listen(await application)
export const webSocket = async () => websocket(await application)

class Greeter {
  greet = () => 'hello'
}
export const service = createService(Greeter)
export const started = startService(Greeter)
export const testApp = createTestApp()
export const testSocket = async () => connect(await testApp, '/ws')
export const fakeOutbox = testOutbox()
