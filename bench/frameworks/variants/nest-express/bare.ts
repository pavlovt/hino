import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { bareModule } from '../nest/bare.js'
import { listen } from '../nest/listen.js'

export const start = async () => listen(await NestFactory.create(bareModule, { logger: false }))
