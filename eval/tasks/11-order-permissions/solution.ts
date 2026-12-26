import {
  Controller,
  createApp,
  createToken,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Patch,
  Post,
} from 'hinojs'
import { auth, definePermissions } from 'hinojs/auth'
import type { Context } from 'hono'
import { z } from 'zod'

interface User {
  id: number
  role: 'customer' | 'support' | 'admin'
}
interface Order {
  id: number
  owner: number
  note: string
  status: 'open' | 'cancelled'
}
export interface Deps {
  users: Record<string, User>
  orders: Order[]
}
type Can = { order: { actions: 'read' | 'update' | 'cancel'; subject: Order } }
const { Permission, Access, decide } = definePermissions<Can>()

const permits = (user: User) =>
  decide((need) => {
    if (user.role === 'admin') return true
    if (need.action === 'cancel') return false
    if (user.role === 'support') return need.action === 'read'
    return need.subject === undefined || need.subject.owner === user.id
  })

const Stored = createToken<Order[]>('Stored')

@Injectable()
class Orders {
  readonly all = inject(Stored)

  get(id: number) {
    const order = this.all.find((entry) => entry.id === id)
    if (!order) throw new NotFoundException('No such order')
    return order
  }
}

const one = { params: z.object({ id: z.coerce.number().int() }) }
const change = { ...one, body: z.object({ note: z.string() }) }

@Controller('orders')
class OrderController {
  private orders = inject(Orders)
  private access = inject(Access)

  @Permission('order', 'read')
  @Get()
  async list(_input: Input, c: Context) {
    const may = await this.access.of(c)
    return this.orders.all.filter((order) => may.can('order', 'read', order))
  }
  @Permission('order', 'read')
  @Get(':id', one)
  get({ params }: Input<typeof one>, c: Context) {
    return this.order(c, params.id, 'read')
  }
  @Permission('order', 'update')
  @Patch(':id', change)
  async change({ params, body }: Input<typeof change>, c: Context) {
    const order = await this.order(c, params.id, 'update')
    order.note = body.note
    return order
  }
  @Permission('order', 'cancel')
  @Post(':id/cancel', one)
  @HttpCode(200)
  async cancel({ params }: Input<typeof one>, c: Context) {
    const order = await this.order(c, params.id, 'cancel')
    order.status = 'cancelled'
    return order
  }

  private async order(c: Context, id: number, action: Can['order']['actions']) {
    const order = this.orders.get(id)
    const may = await this.access.of(c)
    may.require('order', action, order)
    return order
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [OrderController],
    providers: [{ provide: Stored, useValue: structuredClone(deps.orders) }],
    plugins: [
      auth<User>({
        authenticator: () => ({
          challenge: 'Bearer',
          authenticate: (c) => users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? '') ?? null,
        }),
        permissions: () => permits,
      }),
    ],
    requireGuards: true,
  })
}
