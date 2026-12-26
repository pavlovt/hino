// Nest as most of its applications are: classes with the decorators of class-validator, and
// `ValidationPipe`. The rules are those of shared/schemas.ts.
import {
  type ArgumentMetadata,
  Body,
  Controller,
  Get,
  Injectable,
  Param,
  Post,
  Query,
  type ValidationError,
  ValidationPipe,
} from '@nestjs/common'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'
import type { Issue } from '../../shared/errors.js'
import { created, imported } from '../../shared/schemas.js'
import { Shop } from '../../shared/shop.js'
import { InvalidException, inPart } from './errors.js'
import { Customer } from './guard.js'
import { Public } from './public.js'

const flat = (errors: ValidationError[], above = ''): Array<Omit<Issue, 'in'>> =>
  errors.flatMap(({ property, constraints = {}, children = [] }) => [
    ...Object.values(constraints).map((message) => ({ path: above + property, message })),
    ...flat(children, `${above}${property}.`),
  ])

@Injectable()
export class ClassPipe extends ValidationPipe {
  constructor() {
    super({
      transform: true, // the handler gets the class, with its defaults and its numbers
      whitelist: true, // and nothing that the class does not have
      exceptionFactory: (errors) => new InvalidException(flat(errors)),
    })
  }

  override transform(value: unknown, metadata: ArgumentMetadata) {
    if (metadata.type === 'custom') return super.transform(value, metadata)
    return inPart(super.transform(value, metadata), metadata)
  }
}

class ById {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  id!: number
}

class Search {
  @IsString()
  @Length(1, 100)
  q!: string

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20

  @IsIn(['name', 'price'])
  sort: 'name' | 'price' = 'name'

  // Not `@Type(() => Boolean)`, which takes the text "false" for true.
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsOptional()
  @IsBoolean()
  active?: boolean
}

class Item {
  @IsString()
  @Length(1, 100)
  name!: string

  @IsInt()
  @Min(0)
  price!: number

  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  tags: string[] = []
}

class ImportLine {
  @IsString()
  @Length(1, 40)
  sku!: string

  @IsString()
  @MaxLength(100)
  name!: string

  @IsInt()
  @Min(1)
  quantity!: number

  @IsInt()
  @Min(0)
  price!: number
}

class Import {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ImportLine)
  lines!: ImportLine[]
}

class OrderPage {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20

  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  cursor?: number

  @IsOptional()
  @IsIn(['placed', 'confirmed', 'shipped', 'cancelled'])
  status?: 'placed' | 'confirmed' | 'shipped' | 'cancelled'

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  since?: Date

  @Type(() => Date)
  @IsOptional()
  @IsDate()
  until?: Date
}

class OrderLine {
  @IsInt()
  @Min(1)
  productId!: number

  @IsInt()
  @Min(1)
  @Max(1000)
  quantity!: number
}

class NewOrder {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique((line: OrderLine) => line.productId)
  @ValidateNested({ each: true })
  @Type(() => OrderLine)
  lines!: OrderLine[]
}

class NewBasket {
  @IsInt()
  @Min(0)
  total!: number
}

@Public()
@Controller()
class InputController {
  @Get('search')
  search(@Query() query: Search) {
    return query
  }

  @Post('items')
  create(@Body() item: Item) {
    return created(item)
  }

  @Post('imports')
  import(@Body() body: Import) {
    return imported(body)
  }
}

@Controller()
class ShopController {
  constructor(private readonly shop: Shop) {}

  @Public()
  @Get('products/:id')
  product(@Param() { id }: ById) {
    return this.shop.product(id)
  }

  @Post('baskets')
  open(@Customer() customer: number, @Body() { total }: NewBasket) {
    return this.shop.open(customer, total)
  }

  @Get('orders')
  list(@Customer() customer: number, @Query() page: OrderPage) {
    return this.shop.orders(customer, page)
  }

  @Get('orders/:id')
  show(@Customer() customer: number, @Param() { id }: ById) {
    return this.shop.order(customer, id)
  }

  @Post('orders')
  place(@Customer() customer: number, @Body() order: NewOrder) {
    return this.shop.place(customer, order)
  }
}

export const classes = { pipe: ClassPipe, controllers: [InputController, ShopController] }
