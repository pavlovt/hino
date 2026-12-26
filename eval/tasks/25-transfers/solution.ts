import { PGlite } from '@electric-sql/pglite'
import { defineRelations, sql } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import {
  ConflictException,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  type OnApplicationBootstrap,
  Post,
} from 'hinojs'
import { databaseErrors, defineDatabase } from 'hinojs/drizzle'
import { z } from 'zod'

const accounts = pgTable('accounts', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  owner: text().notNull(),
  balance: integer().notNull(),
})
const transfers = pgTable('transfers', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  from: integer('from_account').notNull(),
  to: integer('to_account').notNull(),
  amount: integer().notNull(),
})
const relations = defineRelations({ accounts, transfers })
const { Database, Repository } = defineDatabase(relations, () => drizzle({ client: new PGlite(), relations }))

@Injectable()
class Tables implements OnApplicationBootstrap {
  private database = inject(Database)

  async onApplicationBootstrap() {
    await this.database.db.execute(sql`
      create table accounts (
        id integer primary key generated always as identity,
        owner text not null,
        balance integer not null
      )`)
    await this.database.db.execute(sql`
      create table transfers (
        id integer primary key generated always as identity,
        from_account integer not null references accounts (id),
        to_account integer not null references accounts (id),
        amount integer not null
      )`)
  }
}

@Injectable()
class Accounts extends Repository('accounts') {}

@Injectable()
class Transfers extends Repository('transfers') {
  private accounts = inject(Accounts)

  make({ from, to, amount }: { from: number; to: number; amount: number }) {
    return this.transaction(async () => {
      // Locked in the order of the ids, so that two transfers in opposite directions cannot block each other.
      for (const id of [from, to].sort((a, b) => a - b)) await this.accounts.getById(id, { lock: 'update' })
      const payer = await this.accounts.getById(from)
      const payee = await this.accounts.getById(to)
      if (payer.balance < amount) throw new ConflictException('Not enough money')
      await this.accounts.update(from, { balance: payer.balance - amount })
      await this.accounts.update(to, { balance: payee.balance + amount })
      return this.insert({ from, to, amount })
    })
  }
  async of(id: number) {
    await this.accounts.getById(id)
    return this.findMany({ where: { OR: [{ from: id }, { to: id }] }, orderBy: { id: 'asc' } })
  }
}

const open = { body: z.object({ owner: z.string().min(1), balance: z.number().int().min(0) }) }
const one = { params: z.object({ id: z.coerce.number().int() }) }
const id = z.number().int()
const transfer = {
  body: z
    .object({ from: id, to: id, amount: z.number().int().positive() })
    .refine(({ from, to }) => from !== to, 'The accounts are the same'),
}

@Controller()
class BankController {
  private accounts = inject(Accounts)
  private transfers = inject(Transfers)

  @Post('accounts', open)
  open({ body }: Input<typeof open>) {
    return this.accounts.insert(body)
  }
  @Get('accounts/:id', one)
  account({ params }: Input<typeof one>) {
    return this.accounts.getById(params.id)
  }
  @Get('accounts/:id/transfers', one)
  history({ params }: Input<typeof one>) {
    return this.transfers.of(params.id)
  }
  @Post('transfers', transfer)
  transfer({ body }: Input<typeof transfer>) {
    return this.transfers.make(body)
  }
}

export async function build() {
  return createApp({ controllers: [BankController], providers: [Tables], mapError: databaseErrors() })
}
