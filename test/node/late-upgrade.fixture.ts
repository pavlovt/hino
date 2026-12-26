// Run as a process of its own by sockets-edge.test.ts: an unhandled rejection ends a Node process.
import { connect } from 'node:net'
import { Controller, createApp } from '../../src/index.js'
import { listen } from '../../src/node/index.js'
import { Socket, sockets } from '../../src/ws/index.js'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

@Controller('late')
class Late {
  @Socket()
  async open() {
    await wait(400)
    throw new Error('after the refusal')
  }
}

const app = await createApp({ controllers: [Late], plugins: [sockets()], streamGrace: 50, logger: false })
const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
const client = connect(server.port, '127.0.0.1')
client.on('error', () => {})
client.write(
  'GET /late HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
)
await wait(150)
if (process.argv[2] === 'control') void Promise.reject(new Error('nobody waits'))
const answer = new Promise((resolve) => client.once('data', (data) => resolve(String(data).split('\r\n')[0])))
void server.close()
console.log(await answer)
await wait(700)
console.log('alive')
process.exit(0)
