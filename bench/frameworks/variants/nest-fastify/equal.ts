import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify'
import { BODY_LIMIT } from '../../shared/limits.js'
import type { Services } from '../../shared/run.js'
import { equalModule, type Validation } from '../nest/equal.js'
import { listen } from '../nest/listen.js'
import { zod } from '../nest/zod.js'
import { FileController } from './files.js'

export const start = (services: Services) => startWith(services, zod)

export async function startWith(services: Services, validation: Validation) {
  const app = await NestFactory.create<NestFastifyApplication>(
    equalModule(services, validation, FileController),
    new FastifyAdapter({ bodyLimit: BODY_LIMIT }),
    { logger: false },
  )
  return listen(app)
}
