import { connect } from 'node:net'
import { type Context, Hono } from 'hono'
import { describe, expect, test } from 'vitest'
import { Controller, clientAddress, createApp, Get, type Input, type TrustProxy } from '../../src/index.js'
import { listen } from '../../src/node/index.js'
import { rateLimit } from '../../src/rate-limit/index.js'

@Controller('address')
class AddressController {
  @Get()
  get(_input: Input, c: Context) {
    return { address: clientAddress(c) ?? null }
  }
}

/** What `@hono/node-server` passes for a connection from `address`. */
const from = (address: string) => ({ incoming: { socket: { remoteAddress: address } } })

async function ask(trustProxy: TrustProxy | undefined, peer: string | undefined, forwarded?: string) {
  const app = await createApp({
    controllers: [AddressController],
    logger: false,
    ...(trustProxy === undefined ? {} : { trustProxy }),
  })
  const response = await app.request(
    '/address',
    forwarded === undefined ? {} : { headers: { 'x-forwarded-for': forwarded } },
    peer === undefined ? undefined : from(peer),
  )
  return ((await response.json()) as { address: string | null }).address
}

describe('clientAddress', () => {
  test('is undefined without a connection', async () => {
    expect(await ask(undefined, undefined)).toBeNull()
    expect(await ask(['10.0.0.0/8'], undefined, '1.2.3.4')).toBeNull()
  })

  test('ignores X-Forwarded-For without trustProxy', async () => {
    expect(await ask(undefined, '203.0.113.7', '1.2.3.4')).toBe('203.0.113.7')
    expect(await ask(0, '203.0.113.7', '1.2.3.4')).toBe('203.0.113.7')
    expect(await ask([], '203.0.113.7', '1.2.3.4')).toBe('203.0.113.7')
  })

  test.each<[TrustProxy, string, string | undefined, string]>([
    // A number of hops. What the client wrote in front is never reached.
    [1, '10.0.0.1', '203.0.113.7', '203.0.113.7'],
    [1, '10.0.0.1', '6.6.6.6, 203.0.113.7', '203.0.113.7'],
    [2, '10.0.0.1', '6.6.6.6, 203.0.113.7, 10.0.0.2', '203.0.113.7'],
    [1, '10.0.0.1', undefined, '10.0.0.1'],
    [3, '10.0.0.1', '203.0.113.7', '203.0.113.7'],
    // A list: only from a peer on it, and only past the hops on it.
    [['10.0.0.0/8'], '10.0.0.1', '6.6.6.6, 203.0.113.7, 10.9.9.9', '203.0.113.7'],
    [['10.0.0.0/8'], '11.0.0.1', '6.6.6.6', '11.0.0.1'],
    [['10.0.0.1'], '10.0.0.1', '6.6.6.6, 10.0.0.2', '10.0.0.2'],
    [['10.0.0.0/8'], '10.0.0.1', '10.0.0.3, 10.0.0.2', '10.0.0.3'],
    [['172.16.0.0/12'], '172.31.0.1', '203.0.113.7', '203.0.113.7'],
    [['172.16.0.0/12'], '172.32.0.1', '203.0.113.7', '172.32.0.1'],
    [['0.0.0.0/0'], '9.9.9.9', '203.0.113.7', '203.0.113.7'],
    [['fd00::/8', '::1'], '::1', '2001:db8::7, fd12::1', '2001:db8::7'],
    [['10.0.0.0/8'], '::ffff:10.0.0.1', '203.0.113.7', '203.0.113.7'],
    [['::ffff:10.0.0.0/104'], '10.0.0.1', '203.0.113.7', '203.0.113.7'],
  ])('trustProxy %j, peer %s, header %s: %s', async (trust, peer, forwarded, expected) => {
    expect(await ask(trust, peer, forwarded)).toBe(expected)
  })

  test('with a number of proxies, reads the header where the runtime names no peer', async () => {
    expect(await ask(1, undefined, '6.6.6.6, 203.0.113.7')).toBe('203.0.113.7')
  })

  test.each([
    'unknown',
    '',
    ' ',
    '1.2.3',
    '1.2.3.256',
    '01.2.3.4',
    '1.2.3.4.5',
    ':::',
    '1::2::3',
    '12345::',
    '1:2:3:4:5:6:7:8:9',
    '1:2:3:4:5:6:7::8',
    '::1.2.3',
    '[::1',
    `${'a:'.repeat(5000)}`,
    '<script>',
  ])('stops at the malformed entry %j, and believes nothing in front of it', async (entry) => {
    expect(await ask(2, '10.0.0.1', `6.6.6.6, ${entry}`)).toBe('10.0.0.1')
    expect(await ask(['0.0.0.0/0'], '10.0.0.1', `6.6.6.6, ${entry}, 10.0.0.2`)).toBe('10.0.0.2')
  })

  test.each([
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['::ffff:cb00:7107', '203.0.113.7'],
    ['203.0.113.7:51234', '203.0.113.7'],
    ['[2001:DB8::7]:51234', '2001:db8::7'],
    ['2001:0db8:0000:0000:0000:0000:0000:0007', '2001:db8::7'],
    ['2001:db8:0:1:0:0:0:1', '2001:db8:0:1::1'],
    ['1:0:2:0:3:0:4:0', '1:0:2:0:3:0:4:0'],
    ['fe80::1%eth0', 'fe80::1'],
    ['::', '::'],
    ['64:ff9b::1.2.3.4', '64:ff9b::102:304'],
  ])('writes %s as %s', async (entry, expected) => {
    expect(await ask(1, '10.0.0.1', entry)).toBe(expected)
  })

  test('a wrong trustProxy stops the boot', async () => {
    for (const trustProxy of ['10.0.0.0/33', 'loopback', '10.0.0.0/8/8', '::ffff:10.0.0.0/8', '1.2.3.4/x']) {
      await expect(createApp({ trustProxy: [trustProxy], logger: false })).rejects.toThrow(
        `trustProxy: "${trustProxy}" is not an IP address or a CIDR range`,
      )
    }
    await expect(createApp({ trustProxy: -1, logger: false })).rejects.toThrow('not a number of proxies')
    await expect(createApp({ trustProxy: true as never, logger: false })).rejects.toThrow('trustProxy takes')
  })

  test('works in the app middleware, in the access log and inside a mounted router', async () => {
    const seen: Array<string | undefined> = []
    const app = await createApp({
      trustProxy: 1,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      accessLog: { skip: (c) => seen.push(clientAddress(c)) > 0 },
      middleware: [
        async (c, next) => {
          seen.push(clientAddress(c))
          await next()
        },
      ],
      mount: [
        {
          path: '/auth',
          router: new Hono().post('/login', (c) => c.text(clientAddress(c) ?? 'none')),
          public: true,
        },
      ],
    })
    const response = await app.request(
      '/auth/login',
      { method: 'POST', headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.7' } },
      from('10.0.0.1'),
    )
    expect(await response.text()).toBe('203.0.113.7')
    expect(seen).toEqual(['203.0.113.7', '203.0.113.7'])
  })

  test('reads what Bun and Deno pass', async () => {
    const app = await createApp({ controllers: [AddressController], logger: false })
    const address = async (env: unknown) =>
      ((await (await app.request('/address', {}, env)).json()) as { address: string }).address
    const server = { requestIP: () => ({ address: '203.0.113.7' }) }
    expect(await address(server)).toBe('203.0.113.7')
    expect(await address({ server })).toBe('203.0.113.7')
    expect(await address({ server: { requestIP: () => null } })).toBeNull()
    expect(await address({ remoteAddr: { hostname: '203.0.113.8' } })).toBe('203.0.113.8')
  })

  test('trustProxy with an instance that has routes already stops the boot', async () => {
    const used = new Hono().use(async (_c, next) => next())
    await expect(createApp({ hono: used, trustProxy: 1, logger: false })).rejects.toThrow(
      'hino: `trustProxy` is set, and the Hono instance in `hono` already has routes or middleware (ALL /*)',
    )
    await (await createApp({ hono: used, logger: false })).close()
    await (await createApp({ hono: used, trustProxy: 0, logger: false })).close()

    // What is added afterwards sees the client, whichever way the request comes in.
    const app = await createApp({ hono: new Hono(), trustProxy: 1, logger: false })
    app.hono.get('/late', (c) => c.text(clientAddress(c) ?? 'none'))
    const init = { headers: { 'x-forwarded-for': '203.0.113.7' } }
    const request = () => new Request('http://localhost/late', init)
    for (const response of [
      await app.request('/late', init, from('10.0.0.1')),
      await app.fetch(request(), from('10.0.0.1')),
      await app.hono.fetch(request(), from('10.0.0.1')),
      await new Hono().route('/', app.hono).request('/late', init, from('10.0.0.1')),
    ]) {
      expect(await response.text()).toBe('203.0.113.7')
    }
    const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
    const response = await fetch(`http://127.0.0.1:${server.port}/late`, init)
    expect(await response.text()).toBe('203.0.113.7')
    await server.close()
  })

  test.each([
    ['trustProxy', { trustProxy: ['10.0.0.0/8'] }],
    ['the rate-limit plugin', { plugins: [rateLimit({ limit: 9, window: 1000 })] }],
  ])('is known for a client that has reset its connection, with %s', async (_name, options) => {
    let arrived!: () => void
    const arrival = new Promise<void>((resolve) => (arrived = resolve))
    let seen!: (address: string | undefined) => void
    const address = new Promise<string | undefined>((resolve) => (seen = resolve))
    const app = await createApp({
      ...options,
      logger: false,
      middleware: [
        async (c, next) => {
          const { socket } = (c.env as { incoming: { socket: { destroyed: boolean } } }).incoming
          arrived()
          while (!socket.destroyed) await new Promise((resolve) => setTimeout(resolve, 5))
          seen(clientAddress(c))
          await next()
        },
      ],
    })
    const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
    try {
      const client = connect(server.port, '127.0.0.1')
      client.on('error', () => {})
      client.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n')
      await arrival
      client.resetAndDestroy()
      expect(await address).toBe('127.0.0.1')
    } finally {
      await server.close()
    }
  })

  test('is the peer of a real connection', async () => {
    const app = await createApp({ controllers: [AddressController], logger: false })
    const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/address`, {
        headers: { 'x-forwarded-for': '6.6.6.6' },
      })
      expect(await response.json()).toEqual({ address: '127.0.0.1' })
    } finally {
      await server.close()
    }
  })
})
