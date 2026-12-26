import type { AddressInfo } from 'node:net'
import type { INestApplication } from '@nestjs/common'
import type { Running } from '../../shared/run.js'

export async function listen(app: INestApplication): Promise<Running> {
  await app.listen(0, '127.0.0.1')
  return { port: (app.getHttpServer().address() as AddressInfo).port, close: () => app.close() }
}
