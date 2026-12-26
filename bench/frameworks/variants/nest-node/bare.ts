import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { NodeAdapter } from '@nestjs/platform-node'
import { bareModule } from '../nest/bare.js'
import { listen } from '../nest/listen.js'

export const start = async () =>
  listen(await NestFactory.create(bareModule, new NodeAdapter(), { logger: false }))
