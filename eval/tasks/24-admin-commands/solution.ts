import {
  ConflictException,
  Controller,
  createApp,
  createToken,
  Get,
  Injectable,
  type Input,
  inject,
  Post,
} from 'hinojs'
import { command } from 'hinojs/tasks'
import { z } from 'zod'

export interface Deps {
  audit(line: string): Promise<void>
}
const Audit = createToken<Deps>('Audit')
const Role = z.enum(['member', 'admin'])
interface User {
  email: string
  role: z.infer<typeof Role>
}

@Injectable()
class Users {
  private rows: User[] = []
  private audit = inject(Audit)

  all() {
    return this.rows
  }
  find(email: string) {
    return this.rows.find((user) => user.email === email)
  }
  async add(email: string, role: User['role'] = 'member') {
    if (this.find(email)) return undefined
    const user = { email, role }
    this.rows.push(user)
    await this.audit.audit(`${email} is ${role}`)
    return user
  }
  async grant(email: string, role: User['role'], dry: boolean) {
    const user = this.find(email)
    if (!user) throw new Error(`There is no user ${email}`)
    if (dry || user.role === role) return { ...user, changed: false }
    user.role = role
    await this.audit.audit(`${email} is ${role}`)
    return { ...user, changed: true }
  }
}

const add = { body: z.object({ email: z.email() }) }

@Controller('users')
class UserController {
  private users = inject(Users)

  @Get()
  list() {
    return this.users.all()
  }
  @Post('', add)
  async add({ body }: Input<typeof add>) {
    const user = await this.users.add(body.email)
    if (!user) throw new ConflictException('There is such a user')
    return user
  }
}

export const commands = {
  grant: command({
    description: 'Sets the role of a user',
    options: { role: { type: 'string' }, dry: { type: 'boolean' } },
    positionals: ['email'],
    args: z.object({ email: z.email(), role: Role, dry: z.boolean().default(false) }),
    run: ({ email, role, dry }) => inject(Users).grant(email, role, dry),
  }),
  import: command({
    description: 'Adds users',
    options: { role: { type: 'string' } },
    positionals: ['emails...'],
    args: z.object({ emails: z.array(z.email()).min(1), role: Role.default('member') }),
    async run({ emails, role }) {
      const users = inject(Users)
      let added = 0
      for (const email of emails) if (await users.add(email, role)) added++
      return added
    },
  }),
}

export async function build(deps: Deps) {
  return createApp({ controllers: [UserController], providers: [{ provide: Audit, useValue: deps }] })
}
