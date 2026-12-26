import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { type NestNodeApplication, NodeAdapter } from '@nestjs/platform-node'
import { BODY_LIMIT } from '../../shared/limits.js'
import type { Services } from '../../shared/run.js'
import { equalModule, type Validation } from '../nest/equal.js'
import { listen } from '../nest/listen.js'
import { zod } from '../nest/zod.js'
import { FileController } from './files.js'

export const start = (services: Services) => startWith(services, zod)

export async function startWith(services: Services, validation: Validation) {
  const app = await NestFactory.create<NestNodeApplication>(
    equalModule(services, validation, FileController),
    new NodeAdapter(),
    { logger: false },
  )
  app.useBodyParser('json', { limit: BODY_LIMIT })
  return listen(app)
}
