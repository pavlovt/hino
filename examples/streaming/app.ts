/**
 * Streaming: a route that sends server-sent events, for text that arrives piece by piece
 * or the progress of long work.
 *
 * Guide: docs/streaming.md
 *
 * Not like Nest: `@Sse()` has Nest's name, but the handler returns an async iterable
 * (usually it is an async generator), not an RxJS Observable, and yields plain values, not
 * `MessageEvent` objects. `@Sse()` goes with `@Get`, `@Post` or any other route decorator.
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
  Post,
  Sse,
  sse,
} from 'hinojs'
import { z } from 'zod'

@Injectable()
export class Writer {
  private drafts = new Map<number, string>([[1, 'Hino is an application layer for Hono']])
  stoppedEarly = 0

  // Stands for a language model that writes a summary word by word.
  async *summarise(id: number, signal: AbortSignal) {
    const draft = this.drafts.get(id)
    if (!draft) throw new NotFoundException(`No draft with id ${id}`)
    try {
      for (const word of draft.split(' ')) {
        if (signal.aborted) return
        yield word
        await new Promise((resolve) => setTimeout(resolve, 1))
      }
    } finally {
      if (signal.aborted) this.stoppedEarly += 1
    }
  }
}

const summary = {
  params: z.object({ id: z.coerce.number() }),
  // Describes one event. Each event's data is passed through it.
  response: z.object({ word: z.string() }),
}

@Controller('drafts')
export class DraftController {
  private writer = inject(Writer)

  // Each yielded value is one event with the value as JSON. The status is 200, also for POST.
  // `signal` aborts when the client goes away or the app shuts down: pass it on.
  @Sse()
  @Post(':id/summary', summary)
  async *summary({ params, signal }: Input<typeof summary>) {
    // An error before the first yield is an ordinary HTTP error: here a 404.
    for await (const word of this.writer.summarise(params.id, signal)) {
      yield { word }
    }
  }

  // sse() gives an event a name and an id.
  @Sse()
  @Get('progress')
  async *progress() {
    for (const percent of [0, 50, 100]) yield sse({ event: 'progress', id: percent, data: { percent } })
    yield sse({ event: 'done', data: { ok: true } })
  }
}

export const options = {
  controllers: [DraftController],
  // How long an open stream may go on after the app starts to close. Default 2000.
  streamGrace: 1_000,
} satisfies AppOptions

export const buildApp = () => createApp(options)
