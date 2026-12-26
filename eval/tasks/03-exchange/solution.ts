import {
  Controller,
  createApp,
  createToken,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
  ServiceUnavailableException,
} from 'hinojs'
import { z } from 'zod'

export interface Deps {
  rate(currency: string): Promise<number | null>
}
export const Rates = createToken<Deps>('Rates')

const Wanted = z.object({ amount: z.number().positive(), to: z.string().regex(/^[A-Z]{3}$/) })
const convert = { query: Wanted.extend({ amount: z.coerce.number().positive() }) }
const quote = { body: Wanted }
const one = { params: z.object({ id: z.coerce.number().int() }) }

@Injectable()
class Converter {
  private rates = inject(Rates)
  conversions = 0

  async convert(amount: number, to: string) {
    let rate: number | null
    try {
      rate = await this.rates.rate(to)
    } catch {
      throw new ServiceUnavailableException('The rates are not available')
    }
    if (rate === null) throw new NotFoundException(`No rate for ${to}`)
    this.conversions++
    return { amount, to, result: Math.round(amount * rate * 100) / 100 }
  }
}

@Controller()
class ConvertController {
  private converter = inject(Converter)

  @Get('convert', convert)
  convert({ query }: Input<typeof convert>) {
    return this.converter.convert(query.amount, query.to)
  }
  @Get('stats')
  stats() {
    return { conversions: this.converter.conversions }
  }
}

@Controller('quotes')
class QuoteController {
  private converter = inject(Converter)
  private quotes: object[] = []

  @Post('', quote)
  async add({ body }: Input<typeof quote>) {
    const converted = await this.converter.convert(body.amount, body.to)
    const added = { id: this.quotes.length + 1, ...converted }
    this.quotes.push(added)
    return added
  }
  @Get(':id', one)
  get({ params }: Input<typeof one>) {
    const found = this.quotes[params.id - 1]
    if (!found) throw new NotFoundException('No such quote')
    return found
  }
}

export async function build(deps: Deps) {
  return createApp({
    controllers: [ConvertController, QuoteController],
    providers: [{ provide: Rates, useValue: deps }],
  })
}
