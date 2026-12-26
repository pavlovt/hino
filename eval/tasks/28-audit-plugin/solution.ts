import {
  Controller,
  createApp,
  createDecorator,
  Delete,
  Get,
  Injectable,
  type Input,
  inject,
  type Logger,
  NotFoundException,
  type Plugin,
  Post,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import type { Context } from 'hono'
import { z } from 'zod'

interface Entry {
  action: string
  user: string | null
  status: number
  body: unknown
}
type Store = (entries: Entry[]) => Promise<void>

export const Audited = createDecorator<string>()

function hide(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hide)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === 'password' || key === 'token' ? '[hidden]' : hide(item),
    ]),
  )
}

class Recorder {
  private waiting: Entry[] = []
  private timer: NodeJS.Timeout | undefined
  /** One call after the other, so that the order stays. */
  private storing = Promise.resolve()

  constructor(
    private store: Store,
    private logger: () => Logger,
  ) {}

  add(entry: Entry) {
    this.waiting.push(entry)
    if (this.waiting.length >= 10) void this.flush()
    else this.timer ??= setTimeout(() => void this.flush(), 200)
  }
  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    this.storing = this.storing.then(async () => {
      if (this.waiting.length === 0) return
      const batch = this.waiting
      this.waiting = []
      try {
        await this.store(batch)
      } catch {
        // Not the error's text: a store may have the entries in it.
        this.logger().error('The audit entries could not be stored', { entries: batch.length })
        this.waiting = [...batch, ...this.waiting]
        this.timer ??= setTimeout(() => void this.flush(), 200)
      }
    })
    return this.storing
  }
  async stop() {
    await this.flush()
    if (this.waiting.length) await this.flush()
    clearTimeout(this.timer)
  }
}

export function audit(options: { user: (c: Context) => string | undefined; store: Store }): Plugin {
  let logger: Logger
  const recorder = new Recorder(options.store, () => logger)
  return {
    name: 'audit',
    setup(app) {
      logger = app.logger
    },
    route(route) {
      const action = route.metadata.get(Audited.KEY) as string | undefined
      if (action === undefined) return undefined
      return {
        before: async (c, next) => {
          await next()
          const { status } = c.res
          // Hono keeps the body that the validation has read, so it can be read again.
          const body: unknown = status < 400 ? await c.req.json().catch(() => null) : null
          recorder.add({ action, user: options.user(c) ?? null, status, body: hide(body) })
        },
      }
    },
    stop: () => recorder.stop(),
  }
}

export interface Deps {
  users: Record<string, string>
  store: Store
}
interface User {
  name: string
}
const Caller = callerKey<User>()

const create = {
  body: z.object({
    name: z.string().min(1),
    password: z.string().min(1),
    devices: z.array(z.object({ label: z.string(), token: z.string() })).default([]),
  }),
}
const one = { params: z.object({ id: z.coerce.number().int() }) }

@Injectable()
class Users {
  readonly rows = new Map<number, string>()
  private last = 0

  add(name: string) {
    this.rows.set(++this.last, name)
    return { id: this.last, name }
  }
}

@Controller('users')
class UserController {
  private users = inject(Users)

  @Get()
  list() {
    return [...this.users.rows].map(([id, name]) => ({ id, name }))
  }
  @Audited('user.create')
  @Post('', create)
  create({ body }: Input<typeof create>) {
    return this.users.add(body.name)
  }
  @Audited('user.delete')
  @Delete(':id', one)
  remove({ params }: Input<typeof one>) {
    if (!this.users.rows.delete(params.id)) throw new NotFoundException('No such user')
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [UserController],
    plugins: [
      auth<User>({
        authenticator: () => ({
          authenticate(c) {
            const name = users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? '')
            return name === undefined ? null : { name }
          },
        }),
      }),
      audit({ user: (c) => Caller.find(c)?.name, store: deps.store }),
    ],
    guards: [SignedIn],
  })
}
