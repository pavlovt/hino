import { strict as assert } from 'node:assert'
import { type App, as, hidden } from '../../src/hidden.js'

const from = (...addresses: string[]) => ({ 'x-forwarded-for': addresses.join(', ') })
const signIn = async (app: App, password: string, headers: Record<string, string>, name = 'Ana') =>
  await app.send('POST', '/sign-in', { name, password }, headers)

export default hidden({
  level: 'medium',
  feature: 'rate limits, the address behind a proxy',
  pages: ['rate-limiting'],
  deps: () => ({ users: { ana: 'Ana', bo: 'Bo' }, passwords: { Ana: 'right-horse', Bo: 'right-cow' } }),
  tests: {
    'five tries from one address': async (start) => {
      const app = await start()
      const here = from('203.0.113.7')
      assert.deepEqual((await signIn(app, 'right-horse', here)).body, { ok: true })
      for (let n = 0; n < 4; n++)
        assert.equal((await signIn(app, `wrong-${n}`, here, n % 2 ? 'Ana' : 'Bo')).status, 401)
      const sixth = await signIn(app, 'right-horse', here)
      assert.equal(sixth.status, 429)
      const wait = Number(sixth.headers.get('retry-after'))
      assert.ok(wait > 0 && wait <= 60)
      assert.equal((await signIn(app, 'right-horse', from('203.0.113.8'))).status, 200)
      assert.ok(!/right-horse|wrong-1/.test(app.logs()))
    },
    // The mistake: the first entry is taken, which the client writes itself.
    'a header that the client made up gives no more tries': async (start) => {
      const app = await start()
      const statuses: number[] = []
      for (let n = 0; n < 7; n++)
        statuses.push((await signIn(app, 'x', from(`198.51.100.${n}`, '203.0.113.7'))).status)
      assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429, 429])
    },
    'users are counted by user': async (start) => {
      const app = await start()
      const ask = async (user: string, address: string) =>
        (await app.get('/notes', { ...as(user), ...from(address) })).status
      for (let n = 0; n < 10; n++) assert.equal(await ask('ana', `203.0.113.${n}`), 200)
      assert.equal(await ask('ana', '203.0.113.50'), 429)
      assert.equal(await ask('bo', '203.0.113.1'), 200)
      assert.deepEqual((await app.get('/notes', { ...as('bo'), ...from('203.0.113.1') })).body, { of: 'Bo' })
      assert.equal((await app.get('/notes', from('203.0.113.99'))).status, 401)
    },
    'the status has no limit': async (start) => {
      const app = await start()
      for (let n = 0; n < 25; n++) assert.equal((await app.get('/status', from('203.0.113.7'))).status, 200)
      assert.equal((await signIn(app, 'right-horse', from('203.0.113.7'))).status, 200)
    },
  },
})
