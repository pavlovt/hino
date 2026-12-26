import {
  type ArgumentMetadata,
  Body,
  Controller,
  Get,
  Injectable,
  Param,
  Post,
  Query,
  StandardSchemaValidationPipe,
} from '@nestjs/common'
import type { z } from 'zod'
import {
  ById,
  created,
  Import,
  Item,
  imported,
  NewBasket,
  NewOrder,
  OrderPage,
  Search,
} from '../../shared/schemas.js'
import { Shop } from '../../shared/shop.js'
import { InvalidException, inPart } from './errors.js'
import { Customer } from './guard.js'
import { Public } from './public.js'

/** Nest's own pipe for Zod and the like, with the error format of the benchmark. */
@Injectable()
export class SchemaPipe extends StandardSchemaValidationPipe {
  constructor() {
    super({
      exceptionFactory: (issues) =>
        new InvalidException(
          issues.map(({ path = [], message }) => ({ path: path.map(String).join('.'), message })),
        ),
    })
  }

  override transform<T = unknown>(value: T, metadata: ArgumentMetadata) {
    if (!metadata.schema) return super.transform(value, metadata)
    return inPart(super.transform(value, metadata), metadata)
  }
}

type Id = z.infer<typeof ById>

@Public()
@Controller()
class InputController {
  @Get('search')
  search(@Query({ schema: Search }) query: z.infer<typeof Search>) {
    return query
  }

  @Post('items')
  create(@Body({ schema: Item }) item: z.infer<typeof Item>) {
    return created(item)
  }

  @Post('imports')
  import(@Body({ schema: Import }) body: z.infer<typeof Import>) {
    return imported(body)
  }
}

@Controller()
class ShopController {
  constructor(private readonly shop: Shop) {}

  @Public()
  @Get('products/:id')
  product(@Param({ schema: ById }) { id }: Id) {
    return this.shop.product(id)
  }

  @Post('baskets')
  open(@Customer() customer: number, @Body({ schema: NewBasket }) { total }: z.infer<typeof NewBasket>) {
    return this.shop.open(customer, total)
  }

  @Get('orders')
  list(@Customer() customer: number, @Query({ schema: OrderPage }) page: z.infer<typeof OrderPage>) {
    return this.shop.orders(customer, page)
  }

  @Get('orders/:id')
  show(@Customer() customer: number, @Param({ schema: ById }) { id }: Id) {
    return this.shop.order(customer, id)
  }

  @Post('orders')
  place(@Customer() customer: number, @Body({ schema: NewOrder }) order: z.infer<typeof NewOrder>) {
    return this.shop.place(customer, order)
  }
}

export const zod = { pipe: SchemaPipe, controllers: [InputController, ShopController] }
