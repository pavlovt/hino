/**
 * Permissions: who may do what, and to which record. One function of the application decides, and
 * is asked twice: `@Permission('order', 'update')` asks before the handler whether the caller may
 * update any order at all, and the handler asks about this order, once it is loaded.
 *
 * Guide: docs/permissions.md
 *
 * Not like Nest: no `PoliciesGuard`, no `@CheckPolicies()` and no ability factory. The decorator
 * brings its own guard. The rule is a plain function here; CASL or another engine goes behind it.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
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

export interface User {
  id: number
  role: 'admin' | 'member'
}
export interface Order {
  id: number
  owner: number
  note: string
  refunded: boolean
}

// The kinds of things, what can be done to them, and what one of them is. All of it is types:
// `@Permission('order', 'udpate')` does not compile, and neither does a check without its order.
type Can = {
  order: { actions: 'read' | 'update' | 'refund'; subject: Order }
  report: { actions: 'read' }
}
export const { Permission, Access, decide } = definePermissions<Can>()

/**
 * The rule, in one place. `decide` gives `need` its type. Without a `subject` the question is about
 * some order, not about this one.
 */
export const permits = (user: User) =>
  decide((need) => {
    if (user.role === 'admin') return true
    // What a user may do, by name. All else is refused, also an action that is added next year.
    if (need.resource === 'order' && (need.action === 'read' || need.action === 'update')) {
      return need.subject === undefined || need.subject.owner === user.id
    }
    return false
  })

@Injectable()
export class Orders {
  private rows: Order[] = [
    { id: 1, owner: 2, note: '', refunded: false },
    { id: 2, owner: 3, note: '', refunded: false },
  ]

  all() {
    return this.rows
  }

  get(id: number): Order {
    const order = this.rows.find((row) => row.id === id)
    if (!order) throw new NotFoundException()
    return order
  }
}

const one = { params: z.object({ id: z.coerce.number() }) }
const edit = { ...one, body: z.object({ note: z.string() }) }

@Controller('orders')
export class OrderController {
  private orders = inject(Orders)
  private access = inject(Access)

  // A list has no one record to ask about. With a database, put the rule in the query.
  @Permission('order', 'read')
  @Get()
  async list(_input: Input, c: Context) {
    const may = await this.access.of(c)
    return this.orders.all().filter((order) => may.can('order', 'read', order))
  }

  @Permission('order', 'read')
  @Get(':id', one)
  read({ params }: Input<typeof one>, c: Context) {
    return this.order(c, params.id, 'read')
  }

  @Permission('order', 'update')
  @Patch(':id', edit)
  async update({ params, body }: Input<typeof edit>, c: Context) {
    const order = await this.order(c, params.id, 'update')
    order.note = body.note
    return order
  }

  @Permission('order', 'refund')
  @Post(':id/refund', one)
  async refund({ params }: Input<typeof one>, c: Context) {
    const order = await this.order(c, params.id, 'refund')
    order.refunded = true
    return order
  }

  /** The one way to an order in this controller: loaded and asked about, so no route can forget. */
  private async order(c: Context, id: number, action: Can['order']['actions']): Promise<Order> {
    const order = this.orders.get(id)
    const may = await this.access.of(c)
    may.require('order', action, order)
    return order
  }
}

@Controller('reports')
export class ReportController {
  @Permission('report', 'read')
  @Get()
  sales() {
    return { sold: 2 }
  }
}

// In place of a table of users: the token is the name. See the example auth-jwt for real tokens.
// A Map, and not an object: every object has a `constructor`, which would be a user too.
const users = new Map<string, User>([
  ['ada', { id: 1, role: 'admin' }],
  ['bob', { id: 2, role: 'member' }],
])

export const options = {
  controllers: [OrderController, ReportController],
  plugins: [
    auth<User>({
      authenticator: () => ({
        challenge: 'Bearer',
        authenticate: (c) => users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? ''),
      }),
      // This function runs at boot, where it can inject, and `permits` once for a request.
      permissions: () => permits,
    }),
  ],
  requireGuards: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)
