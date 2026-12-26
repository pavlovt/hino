import { Controller, createApp, Delete, Get, type Input, inject, Public, Roles } from 'hinojs'
import { Auth, auth, callerKey, RolesGuard, SignedIn } from 'hinojs/auth'
import type { Context } from 'hono'

interface User {
  name: string
  roles: string[]
}
export interface Deps {
  users: Record<string, User>
}
const Caller = callerKey<User>()

@Controller()
class RestaurantController {
  private auth = inject(Auth)

  @Public()
  @Get('menu')
  async menu(_input: Input, c: Context) {
    const caller = await this.auth.find(c, Caller)
    return { dishes: ['soup', 'pie'], welcome: caller?.name ?? null }
  }
  @Get('orders')
  orders(_input: Input, c: Context) {
    return { orders: [1, 2], for: Caller.get(c).name }
  }
  @Roles('manager')
  @Delete('orders/:id')
  remove() {}
}

@Controller('reports')
@Roles('manager', 'accountant')
class ReportController {
  @Get()
  sales() {
    return { sold: 2 }
  }
  @Roles('accountant')
  @Get('salaries')
  salaries() {
    return { total: 5000 }
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [RestaurantController, ReportController],
    plugins: [
      auth<User>({
        authenticator: () => ({
          challenge: 'Bearer',
          authenticate: (c) =>
            users.get(/^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1] ?? '') ?? null,
        }),
        roles: (user) => user.roles,
      }),
    ],
    guards: [SignedIn, RolesGuard],
    requireGuards: true,
  })
}
