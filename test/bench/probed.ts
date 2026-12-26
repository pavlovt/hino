// A server for server.test.ts, which starts it as a process of its own.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { serveProbe } from '../../bench/load/probe.js'

const server = createServer((_request, response) => response.end('ok')).listen(0, '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo
  serveProbe({ url: `http://127.0.0.1:${port}`, stop: async () => server.close() })
})
