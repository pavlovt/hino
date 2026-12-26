import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { bareModule } from '../nest/bare.js'
import { listen } from '../nest/listen.js'

export const start = async () =>
  listen(await NestFactory.create(bareModule, new FastifyAdapter(), { logger: false }))
