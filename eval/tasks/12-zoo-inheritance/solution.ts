import {
  Controller,
  createApp,
  Delete,
  Get,
  HttpCode,
  type Input,
  NotFoundException,
  Post,
  Public,
  Roles,
} from 'hinojs'
import { auth, callerKey, RolesGuard, SignedIn } from 'hinojs/auth'
import type { Context } from 'hono'
import { z } from 'zod'

interface User {
  name: string
  keeper: boolean
}
export interface Deps {
  users: Record<string, User>
}
const Caller = callerKey<User>()

const add = { body: z.object({ name: z.string().min(1) }) }
const one = { params: z.object({ id: z.coerce.number().int() }) }

interface Entry {
  id: number
  name: string
  addedBy: string
}

abstract class CollectionController {
  protected entries: Entry[] = []
  private last = 0

  protected entry(id: number) {
    const found = this.entries.find((entry) => entry.id === id)
    if (!found) throw new NotFoundException('No such entry')
    return found
  }

  @Get()
  list(): Entry[] {
    return this.entries
  }
  @Post('', add)
  add({ body }: Input<typeof add>, c: Context) {
    const entry = { id: ++this.last, name: body.name, addedBy: Caller.get(c).name }
    this.entries.push(entry)
    return entry
  }
  @Roles('keeper')
  @Delete(':id', one)
  remove({ params }: Input<typeof one>) {
    this.entries.splice(this.entries.indexOf(this.entry(params.id)), 1)
  }
}

@Controller('cats')
class CatController extends CollectionController {
  override list() {
    return this.entries.toSorted((a, b) => a.name.localeCompare(b.name))
  }
}

@Controller('plants')
class PlantController extends CollectionController {
  private watered = new Map<number, number>()

  @Roles('keeper')
  @Post(':id/water', one)
  @HttpCode(200)
  water({ params }: Input<typeof one>) {
    const { id } = this.entry(params.id)
    const watered = (this.watered.get(id) ?? 0) + 1
    this.watered.set(id, watered)
    return { id, watered }
  }
  @Public()
  @Get('season')
  season() {
    return { season: 'spring' }
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [CatController, PlantController],
    plugins: [
      auth<User>({
        authenticator: () => ({
          authenticate: (c) => users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? '') ?? null,
        }),
        roles: (user) => (user.keeper ? ['keeper'] : []),
      }),
    ],
    guards: [SignedIn, RolesGuard],
    requireGuards: true,
  })
}
