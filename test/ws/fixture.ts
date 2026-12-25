import type { Context } from 'hono'
import { vi } from 'vitest'
import { z } from 'zod'
import { type Opening, UPGRADE, type Upgrade, type Wire } from '../../src/http/socket.js'
import {
  type App,
  type AppOptions,
  type Class,
  Controller,
  createContextKey,
  type ExecutionContext,
  type Input,
  type LogFields,
  UnauthorizedException,
  UseGuards,
} from '../../src/index.js'
import { type connect, createTestApp, SocketRefused } from '../../src/testing/index.js'
import { type Connection, type Handlers, Socket, type SocketsOptions, sockets } from '../../src/ws/index.js'

export const User = createContextKey<string>('user')
/** Who the client says it is. */
export const signedIn = ({ c }: ExecutionContext) => {
  const user = c.req.header('x-user')
  if (!user) throw new UnauthorizedException('Sign in', { headers: { 'www-authenticate': 'Bearer' } })
  User.set(c, user)
  return true
}

export const chat = {
  params: z.object({ room: z.string().regex(/^[a-z]{1,20}$/) }),
  query: z.object({ since: z.coerce.number().optional() }),
  receive: { say: z.object({ text: z.string().min(1) }), bye: z.undefined() },
  send: { said: z.object({ from: z.string(), text: z.string() }), hello: z.undefined() },
}

@Controller('chat')
@UseGuards(signedIn)
export class ChatController {
  joined = 0

  @Socket(':room', chat)
  join({ params }: Input<typeof chat>, socket: Connection<typeof chat>): Handlers<typeof chat> {
    this.joined++
    socket.join(params.room)
    const from = User.get(socket.c)
    return {
      say: ({ text }) => socket.room(params.room).send('said', { from, text }),
      bye: () => socket.close(4400, 'Bye'),
    }
  }
}

export interface Line {
  level: string
  message: string
  fields: LogFields
}

/** A logger that keeps its lines. */
export function lines() {
  const all: Line[] = []
  const at =
    (level: string) =>
    (message: string, fields: LogFields = {}) =>
      void all.push({ level, message, fields })
  return { all, logger: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } }
}

export type Options = AppOptions & { sockets?: SocketsOptions }

/** An app with the `sockets()` plugin. */
export function socketApp(controllers: Class[], { sockets: options, plugins = [], ...rest }: Options = {}) {
  return createTestApp({ controllers, plugins: [...plugins, sockets(options)], ...rest })
}

export const as = (user: string, headers: Record<string, string> = {}) => ({
  headers: { 'x-user': user, ...headers },
})

/** What `connect()` was refused with. */
export async function refusal(connecting: ReturnType<typeof connect>): Promise<SocketRefused> {
  try {
    await connecting
  } catch (error) {
    if (error instanceof SocketRefused) return error
    throw error
  }
  throw new Error('The socket opened')
}

/** What makes a request an upgrade. */
export const HANDSHAKE = { connection: 'keep-alive, Upgrade', upgrade: 'websocket' }

/** The place of a socket on a server that never opens it by itself, and a wire that records. */
export function handmade(app: App, path: string, headers: Record<string, string> = {}) {
  let opening: Opening | undefined
  const upgrade: Upgrade = (_c: Context, given) => {
    opening = given
    return new Response(null)
  }
  const wire = {
    buffered: 0,
    send: vi.fn<(text: string) => void>(),
    close: vi.fn<(code: number, reason: string) => void>(),
    cut: vi.fn<() => void>(),
    ping: vi.fn<() => void>(),
    pause: vi.fn<() => void>(),
    resume: vi.fn<() => void>(),
    onMessage: () => {},
    onPong: () => {},
    onClose: () => {},
  } as Wire & {
    buffered: number
    send: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
    cut: ReturnType<typeof vi.fn>
    ping: ReturnType<typeof vi.fn>
    pause: ReturnType<typeof vi.fn>
    resume: ReturnType<typeof vi.fn>
  }
  const response = Promise.resolve(
    app.fetch(new Request(`http://localhost${path}`, { headers: { ...HANDSHAKE, ...headers } }), {
      [UPGRADE]: upgrade,
    }),
  )
  return {
    wire,
    response,
    /** Waits for the answer to the upgrade. */
    async answered() {
      const answer = await response
      if (!opening) throw new Error(`Refused with ${answer.status}`)
      return opening
    },
  }
}

/** Lets promises that are ready settle. */
export const settle = async (turns = 10) => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}
