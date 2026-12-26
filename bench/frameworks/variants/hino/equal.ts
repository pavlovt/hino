import {
  BodyLimit,
  Controller,
  createApp,
  Get,
  HttpException,
  type Input,
  inject,
  Post,
  Public,
  Sse,
  sse,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import { listen } from 'hinojs/node'
import { uploadParts } from 'hinojs/upload'
import type { Context } from 'hono'
import { type Caller as Claims, callerOf, me } from '../../shared/caller.js'
import { Checksum } from '../../shared/checksum.js'
import { failure } from '../../shared/data.js'
import { CHALLENGE, Refused } from '../../shared/errors.js'
import { Feed } from '../../shared/feed.js'
import { BODY_LIMIT, FILE_LIMIT, UPLOAD_LIMIT } from '../../shared/limits.js'
import type { Services } from '../../shared/run.js'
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
  Upload,
} from '../../shared/schemas.js'
import { Shop } from '../../shared/shop.js'
import { PlainController, resourceControllers } from './plain.js'

const Caller = callerKey<Claims>()
const customerOf = (c: Context) => Number(Caller.get(c).sub)

const search = { query: Search }
const createItem = { body: Item }
const importLines = { body: Import }
const byId = { params: ById }
const listOrders = { query: OrderPage }
const placeOrder = { body: NewOrder }
const uploadFile = { body: Upload }
const openBasket = { body: NewBasket }

@Public()
@Controller()
class InputController {
  @Get('search', search)
  search({ query }: Input<typeof search>) {
    return query
  }

  @Post('items', createItem)
  create({ body }: Input<typeof createItem>) {
    return created(body)
  }

  @Post('imports', importLines)
  import({ body }: Input<typeof importLines>) {
    return imported(body)
  }

  @Get('failure')
  fail() {
    throw failure()
  }
}

@Public()
@Controller()
class FileController {
  private feed = inject(Feed)

  @Post('files', uploadFile)
  @BodyLimit(UPLOAD_LIMIT)
  async upload({ body: { file } }: Input<typeof uploadFile>) {
    const sum = new Checksum()
    sum.add(new Uint8Array(await file.arrayBuffer()))
    return sum.of(file.name)
  }

  @Post('files/stream')
  @BodyLimit(UPLOAD_LIMIT)
  async stream(_input: Input, c: Context) {
    const sum = new Checksum()
    let name: string | undefined
    for await (const part of uploadParts(c, { maxFileSize: FILE_LIMIT, maxFiles: 1 })) {
      if (part.kind === 'field') continue
      name = part.filename ?? ''
      for await (const chunk of part.stream) sum.add(chunk)
    }
    if (name === undefined) throw new HttpException('There is no file', 400)
    return sum.of(name)
  }

  @Get('feed')
  @Sse()
  async *events({ signal }: Input) {
    for await (const event of this.feed.subscribe(signal)) yield sse(event)
  }
}

@Controller()
class AccountController {
  private shop = inject(Shop)

  @Get('me')
  me(_input: Input, c: Context) {
    return me(Caller.get(c))
  }

  @Get('overview')
  overview(_input: Input, c: Context) {
    return this.shop.overview(customerOf(c))
  }

  @Post('baskets', openBasket)
  open({ body }: Input<typeof openBasket>, c: Context) {
    return this.shop.open(customerOf(c), body.total)
  }
}

@Controller('products')
class ProductController {
  private shop = inject(Shop)

  @Public()
  @Get(':id', byId)
  show({ params }: Input<typeof byId>) {
    return this.shop.product(params.id)
  }
}

@Controller('orders')
class OrderController {
  private shop = inject(Shop)

  @Get('', listOrders)
  list({ query }: Input<typeof listOrders>, c: Context) {
    return this.shop.orders(customerOf(c), query)
  }

  @Get(':id', byId)
  show({ params }: Input<typeof byId>, c: Context) {
    return this.shop.order(customerOf(c), params.id)
  }

  @Post('', placeOrder)
  place({ body }: Input<typeof placeOrder>, c: Context) {
    return this.shop.place(customerOf(c), body)
  }
}

export async function start({ shop, feed }: Services) {
  const app = await createApp({
    controllers: [
      PlainController,
      InputController,
      FileController,
      AccountController,
      ProductController,
      OrderController,
      ...resourceControllers,
    ],
    providers: [
      { provide: Shop, useValue: shop },
      { provide: Feed, useValue: feed },
    ],
    plugins: [
      auth<Claims>({
        authenticator: () => ({
          challenge: CHALLENGE,
          authenticate: (c) => callerOf(c.req.header('authorization')),
        }),
      }),
    ],
    guards: [SignedIn],
    requireGuards: true,
    bodyLimit: BODY_LIMIT,
    mapError: (error) =>
      error instanceof Refused ? new HttpException(error.message, error.status) : undefined,
    logger: false,
  })
  return listen(app, { port: 0, hostname: '127.0.0.1' })
}
