import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { promisify } from 'node:util'
import { serve } from '@hono/node-server'
import type { Env, Hono } from 'hono'
import type { Running } from '../../shared/run.js'

export function listen<E extends Env>(app: Hono<E>): Promise<Running> {
  return new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, ({ port }: AddressInfo) =>
      resolve({ port, close: promisify((server as Server).close.bind(server)) }),
    )
  })
}
