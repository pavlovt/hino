import { createHmac } from 'node:crypto'
import {
  Controller,
  createApp,
  createConfig,
  Get,
  Injectable,
  type Input,
  inject,
  Logger,
  type OnApplicationBootstrap,
  Post,
} from 'hinojs'
import { z } from 'zod'

const Env = createConfig(
  z.object({
    SHOP_NAME: z.string().min(1),
    SIGNING_KEY: z.string().min(16),
    PAGE_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    // Not z.coerce.boolean(): that takes the text 'false' for true.
    BETA: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  }),
  { name: 'environment' },
)

@Injectable()
class Settings implements OnApplicationBootstrap {
  private env = inject(Env)
  private logger = inject(Logger)

  open() {
    return { shopName: this.env.SHOP_NAME, pageSize: this.env.PAGE_SIZE, beta: this.env.BETA }
  }
  sign(text: string) {
    return createHmac('sha256', this.env.SIGNING_KEY).update(text).digest('hex')
  }
  onApplicationBootstrap() {
    this.logger.info('Configured', this.open())
  }
}

const sign = { body: z.object({ text: z.string() }) }

@Controller()
class SettingsController {
  private settings = inject(Settings)

  @Get('settings')
  show() {
    return this.settings.open()
  }
  @Post('signatures', sign)
  sign({ body }: Input<typeof sign>) {
    return { signature: this.settings.sign(body.text) }
  }
}

export async function build() {
  return createApp({ controllers: [SettingsController] })
}
