import {
  Controller,
  createApp,
  createToken,
  ForbiddenException,
  HttpCode,
  type Input,
  inject,
  NotFoundException,
  Post,
  Roles,
} from 'hinojs'
import { auth, callerKey, RolesGuard, SignedIn } from 'hinojs/auth'
import { type Connection, type Handlers, Socket, Sockets, sockets } from 'hinojs/ws'
import type { Context } from 'hono'
import { z } from 'zod'

interface User {
  name: string
  moderator: boolean
}
export interface Deps {
  users: Record<string, User>
  rooms: Record<string, string[]>
}
const Caller = callerKey<User>()
const Rooms = createToken<Map<string, string[]>>('Rooms')

const text = z.string().trim().min(1).max(200)
const params = z.object({ room: z.string() })
const chat = {
  params,
  receive: { say: z.object({ text }) },
  send: {
    said: z.object({ from: z.string(), text: z.string() }),
    joined: z.object({ name: z.string() }),
    left: z.object({ name: z.string() }),
  },
}
const notice = { params, body: z.object({ text }) }

@Controller('rooms')
class RoomController {
  private rooms = inject(Rooms)
  private sockets = inject(Sockets)

  private members(room: string) {
    const members = this.rooms.get(room)
    if (!members) throw new NotFoundException('No such room')
    return members
  }

  @Socket(':room', chat)
  open({ params }: Input<typeof chat>, socket: Connection<typeof chat>): Handlers<typeof chat> {
    const { name } = Caller.get(socket.c)
    if (!this.members(params.room).includes(name)) throw new ForbiddenException('Not a member')
    const room = socket.room(params.room)
    socket.join(params.room)
    void room.except(socket).send('joined', { name })
    socket.onClose(() => room.send('left', { name }))
    return { say: ({ text }) => room.send('said', { from: name, text }) }
  }

  @Roles('moderator')
  @Post(':room/notices', notice)
  @HttpCode(204)
  async notice({ params, body }: Input<typeof notice>) {
    this.members(params.room)
    await this.sockets
      .of(RoomController, 'open')
      .room(params.room)
      .send('said', { from: 'system', text: body.text })
  }
}

@Controller('sign-out')
class SignOutController {
  private sockets = inject(Sockets)

  @Post()
  @HttpCode(204)
  async signOut(_input: Input, c: Context) {
    await this.sockets.disconnect(Caller.get(c).name)
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [RoomController, SignOutController],
    providers: [{ provide: Rooms, useValue: new Map(Object.entries(deps.rooms)) }],
    plugins: [
      auth<User>({
        authenticator: () => ({
          authenticate: (c) => users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? '') ?? null,
        }),
        roles: (user) => (user.moderator ? ['moderator'] : []),
      }),
      sockets({ caller: (c) => Caller.find(c)?.name }),
    ],
    guards: [SignedIn, RolesGuard],
    requireGuards: true,
  })
}
