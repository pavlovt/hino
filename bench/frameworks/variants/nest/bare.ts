import { Body, Controller, HttpCode, Post } from '@nestjs/common'
import { AppModule } from './plain.js'

@Controller()
class EchoController {
  @Post('echo')
  @HttpCode(200)
  echo(@Body() { lines }: { lines: unknown[] }) {
    return { count: lines.length }
  }
}

export const bareModule = AppModule.with({ controllers: [EchoController] })
