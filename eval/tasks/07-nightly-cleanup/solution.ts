import { randomUUID } from 'node:crypto'
import { Controller, createApp, createToken, Get, Injectable, type Input, inject, Post } from 'hinojs'
import { Cron, Interval, Scheduler, schedule } from 'hinojs/schedule'
import { z } from 'zod'

export interface Deps {
  beat(): Promise<void>
}
const Heart = createToken<Deps>('Heart')

@Injectable()
class Sessions {
  private ends = new Map<string, number>()
  private heart = inject(Heart)

  get kept() {
    return this.ends.size
  }
  open(seconds: number) {
    const id = randomUUID()
    this.ends.set(id, Date.now() + seconds * 1000)
    return { id }
  }
  @Cron('0 3 * * *', { name: 'purge-sessions', timezone: 'Europe/Sofia' })
  purge() {
    for (const [id, end] of this.ends) if (end <= Date.now()) this.ends.delete(id)
  }
  @Interval(100, { name: 'heartbeat' })
  beat() {
    return this.heart.beat()
  }
}

const open = { body: z.object({ user: z.string().min(1), seconds: z.number().int().min(0) }) }

@Controller()
class SessionController {
  private sessions = inject(Sessions)
  private scheduler = inject(Scheduler)

  @Post('sessions', open)
  open({ body }: Input<typeof open>) {
    return this.sessions.open(body.seconds)
  }
  @Get('sessions')
  count() {
    return { kept: this.sessions.kept }
  }
  @Get('jobs')
  jobs() {
    return this.scheduler.jobs().map(({ name, schedule }) => ({ name, schedule }))
  }
}

export async function build(deps: Deps) {
  return createApp({
    controllers: [SessionController],
    providers: [{ provide: Heart, useValue: deps }],
    plugins: [schedule()],
  })
}
