import {
  Controller,
  createApp,
  EventLog,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  Post,
  Sse,
} from 'hinojs'
import { z } from 'zod'

interface Change {
  symbol: string
  price: number
}

@Injectable()
class Prices {
  readonly log = new EventLog<Change>({ size: 100 })
  private newest: Record<string, number> = {}

  set({ symbol, price }: Change) {
    this.newest[symbol] = price
    this.log.add({ symbol, price })
  }
  state() {
    // The id first: a change in between comes twice and not never.
    const { lastId } = this.log
    return { lastId, prices: this.newest }
  }
}

const set = { body: z.object({ symbol: z.string().regex(/^[A-Z]{1,10}$/), price: z.number().positive() }) }
const follow = {
  headers: z.object({ 'last-event-id': z.string().optional() }),
  query: z.object({ symbol: z.string().optional() }),
}

@Controller('prices')
class PriceController {
  private prices = inject(Prices)

  @Post('', set)
  @HttpCode(204)
  set({ body }: Input<typeof set>) {
    this.prices.set(body)
  }
  @Get()
  state() {
    return this.prices.state()
  }
  @Get('events', follow)
  @Sse()
  async *events({ headers, query, signal }: Input<typeof follow>) {
    yield* this.prices.log.read(headers['last-event-id'], signal, {
      filter: ({ symbol }) => query.symbol === undefined || symbol === query.symbol,
    })
  }
}

export async function build() {
  return createApp({ controllers: [PriceController], streamGrace: 500 })
}
