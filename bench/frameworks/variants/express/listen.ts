import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { promisify } from 'node:util'
import type { Express } from 'express'
import type { Running } from '../../shared/run.js'

export function listen(app: Express): Promise<Running> {
  return new Promise((resolve, reject) => {
    const server: Server = app.listen(0, '127.0.0.1', (error) => {
      if (error) return reject(error)
      resolve({
        port: (server.address() as AddressInfo).port,
        close: promisify(server.close.bind(server)),
      })
    })
  })
}
