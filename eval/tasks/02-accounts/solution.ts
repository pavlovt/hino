import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import {
  Controller,
  createApp,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Patch,
  Post,
} from 'hinojs'
import { z } from 'zod'

// Everything that leaves goes through this, so a field of the stored account cannot slip out.
const Account = z.object({ id: z.number(), email: z.string(), name: z.string() })
const byId = z.object({ id: z.coerce.number().int() })
const fields = z.object({ email: z.email(), name: z.string().min(1), password: z.string().min(8) })

const create = { body: fields, response: Account }
const list = { response: z.array(Account) }
const get = { params: byId, response: Account }
const change = {
  params: byId,
  body: fields.pick({ name: true, password: true }).partial(),
  response: Account,
}
const check = {
  params: byId,
  body: z.object({ password: z.string() }),
  response: z.object({ ok: z.boolean() }),
}

type Stored = z.infer<typeof Account> & { salt: Buffer; hash: Buffer }

@Injectable()
class Accounts {
  private rows: Stored[] = []

  private secret(password: string) {
    const salt = randomBytes(16)
    return { salt, hash: scryptSync(password, salt, 32) }
  }
  create({ password, ...rest }: z.infer<typeof fields>) {
    const account = { id: this.rows.length + 1, ...rest, ...this.secret(password) }
    this.rows.push(account)
    return account
  }
  all() {
    return this.rows
  }
  get(id: number) {
    const account = this.rows.find((row) => row.id === id)
    if (!account) throw new NotFoundException('No such account')
    return account
  }
  change(id: number, { name, password }: { name?: string; password?: string }) {
    const account = this.get(id)
    if (name !== undefined) account.name = name
    if (password !== undefined) Object.assign(account, this.secret(password))
    return account
  }
  check(id: number, password: string) {
    const { salt, hash } = this.get(id)
    return timingSafeEqual(scryptSync(password, salt, 32), hash)
  }
}

@Controller('accounts')
class AccountController {
  private accounts = inject(Accounts)

  @Post('', create)
  create({ body }: Input<typeof create>) {
    return this.accounts.create(body)
  }
  @Get('', list)
  list() {
    return this.accounts.all()
  }
  @Get(':id', get)
  get({ params }: Input<typeof get>) {
    return this.accounts.get(params.id)
  }
  @Patch(':id', change)
  change({ params, body }: Input<typeof change>) {
    return this.accounts.change(params.id, body)
  }
  @Post(':id/check', check)
  @HttpCode(200)
  check({ params, body }: Input<typeof check>) {
    return { ok: this.accounts.check(params.id, body.password) }
  }
}

export async function build() {
  return createApp({ controllers: [AccountController] })
}
