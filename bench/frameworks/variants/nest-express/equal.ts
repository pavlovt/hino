import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { BODY_LIMIT } from '../../shared/limits.js'
import type { Services } from '../../shared/run.js'
import { equalModule, type Validation } from '../nest/equal.js'
import { listen } from '../nest/listen.js'
import { zod } from '../nest/zod.js'
import { FileController } from './files.js'

export const start = (services: Services) => startWith(services, zod)

export async function startWith(services: Services, validation: Validation) {
  const app = await NestFactory.create<NestExpressApplication>(
    equalModule(services, validation, FileController),
    { logger: false },
  )
  app.disable('x-powered-by')
  app.useBodyParser('json', { limit: BODY_LIMIT })
  return listen(app)
}
