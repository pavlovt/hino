import { Controller, createApp, createToken, Get, type Input, inject, Post } from 'hinojs'
import { Locks, locks } from 'hinojs/lock'
import { z } from 'zod'

export interface Deps {
  render(month: string): Promise<string>
  read(counter: string): Promise<number>
  write(counter: string, value: number): Promise<void>
}
const World = createToken<Deps>('World')

const ofMonth = { params: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }) }
const counter = { params: z.object({ name: z.string() }) }
const increment = { ...counter, body: z.object({ by: z.number().int().positive() }) }

@Controller('reports')
class ReportController {
  private locks = inject(Locks)
  private world = inject(World)

  @Post(':month', ofMonth)
  render({ params: { month } }: Input<typeof ofMonth>) {
    return this.locks.run(`report:${month}`, async () => ({ month, report: await this.world.render(month) }))
  }
}

@Controller('counters')
class CounterController {
  private locks = inject(Locks)
  private world = inject(World)

  @Post(':name/increments', increment)
  increment({ params: { name }, body: { by } }: Input<typeof increment>) {
    return this.locks.run(
      `counter:${name}`,
      async () => {
        const value = (await this.world.read(name)) + by
        await this.world.write(name, value)
        return { value }
      },
      { wait: 5_000 },
    )
  }
  @Get(':name', counter)
  async get({ params }: Input<typeof counter>) {
    return { value: await this.world.read(params.name) }
  }
}

export async function build(deps: Deps) {
  return createApp({
    controllers: [ReportController, CounterController],
    providers: [{ provide: World, useValue: deps }],
    plugins: [locks()],
  })
}
