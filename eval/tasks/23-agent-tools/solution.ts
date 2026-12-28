import {
  Controller,
  createApp,
  createToken,
  Delete,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
  Roles,
} from 'hinojs'
import { auth, callerKey, RolesGuard, SignedIn } from 'hinojs/auth'
import { mcp, Tool } from 'hinojs/mcp'
import type { Context } from 'hono'
import { z } from 'zod'

interface User {
  id: number
  support: boolean
}
interface Order {
  id: number
  owner: number
  item: string
  refunded: boolean
  margin: number
}
export interface Deps {
  users: Record<string, User>
  orders: Order[]
}
const Caller = callerKey<User>()
const Stored = createToken<Order[]>('Stored')

const Answer = z.object({ id: z.number(), item: z.string(), refunded: z.boolean() })
const find = {
  query: z.object({ refunded: z.enum(['true', 'false']).optional() }),
  response: z.array(Answer),
}
const one = { params: z.object({ id: z.coerce.number().int() }) }
const get = { ...one, response: Answer }
const refund = {
  ...get,
  body: z.object({ reason: z.string().min(1).describe('Why the money goes back, as plain text') }),
}

@Injectable()
class Orders {
  private rows = inject(Stored)

  seenBy(user: User) {
    return this.rows.filter((order) => user.support || order.owner === user.id)
  }
  get(user: User, id: number) {
    const order = this.seenBy(user).find((row) => row.id === id)
    if (!order) throw new NotFoundException('No such order')
    return order
  }
  remove(user: User, id: number) {
    this.rows.splice(this.rows.indexOf(this.get(user, id)), 1)
  }
}

@Controller('orders')
class OrderController {
  private orders = inject(Orders)

  @Get('', find)
  @Tool({ name: 'find_orders', description: 'Lists the orders that the caller may see.' })
  find({ query }: Input<typeof find>, c: Context) {
    const wanted = query.refunded === undefined ? undefined : query.refunded === 'true'
    return this.orders
      .seenBy(Caller.get(c))
      .filter(({ refunded }) => wanted === undefined || refunded === wanted)
  }
  @Get(':id', get)
  @Tool({ name: 'get_order', description: 'One order, by its number.' })
  get({ params }: Input<typeof get>, c: Context) {
    return this.orders.get(Caller.get(c), params.id)
  }
  @Roles('support')
  @Post(':id/refund', refund)
  @HttpCode(200)
  @Tool({ name: 'refund_order', description: 'Gives the money of an order back. For the support only.' })
  refund({ params }: Input<typeof refund>, c: Context) {
    const order = this.orders.get(Caller.get(c), params.id)
    order.refunded = true
    return order
  }
  @Roles('support')
  @Delete(':id', one)
  remove({ params }: Input<typeof one>, c: Context) {
    this.orders.remove(Caller.get(c), params.id)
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
          authenticate: (c) => users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? '') ?? null,
        }),
        roles: (user) => (user.support ? ['support'] : []),
      }),
      // Anyone may connect and read the list; each tool asks the guards of its route.
      mcp({ name: 'shop', version: '1.0.0', public: true }),
    ],
    guards: [SignedIn, RolesGuard],
    requireGuards: true,
  })
}
