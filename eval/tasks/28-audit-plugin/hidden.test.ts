import { strict as assert } from 'node:assert'
import { type App, as, eventually, hidden, sleep } from '../../src/hidden.js'

interface Entry {
  action: string
  user: string | null
  status: number
  body: any
}
const create = (app: App, name: string, more = {}) =>
  app.send('POST', '/users', { name, password: 'pw-secret', ...more }, as('ana'))

export default hidden({
  level: 'hard',
  feature: 'a plugin with a decorator',
  pages: ['plugins', 'decorators', 'lifecycle'],
  deps: () => ({ users: { ana: 'Ana' }, store: async () => {} }),
  tests: {
    // The mistakes: a secret in a list, or an answer that waits for the store.
    'an entry for each audited request, without secrets': async (start) => {
      const calls: Entry[][] = []
      const app = await start({ store: async (entries: Entry[]) => void calls.push(entries) })
      const made = await create(app, 'Bo', { devices: [{ label: 'phone', token: 'tk-secret' }] })
      assert.equal(made.status, 201)
      assert.deepEqual(made.body, { id: 1, name: 'Bo' })
      assert.deepEqual((await app.get('/users', as('ana'))).body, [{ id: 1, name: 'Bo' }])
      assert.equal((await app.send('DELETE', '/users/1', undefined, as('ana'))).status, 204)
      await eventually(() => assert.equal(calls.flat().length, 2))
      const body = { name: 'Bo', password: '[hidden]', devices: [{ label: 'phone', token: '[hidden]' }] }
      assert.deepEqual(calls.flat(), [
        { action: 'user.create', user: 'Ana', status: 201, body },
        { action: 'user.delete', user: 'Ana', status: 204, body: null },
      ])
      assert.ok(!/pw-secret|tk-secret/.test(JSON.stringify(calls) + app.logs()))
    },
    'refused requests are there as well': async (start) => {
      const entries: Entry[] = []
      const app = await start({ store: async (batch: Entry[]) => void entries.push(...batch) })
      assert.equal((await app.send('POST', '/users', { name: 'x', password: 'pw-secret' })).status, 401)
      assert.equal((await app.send('POST', '/users', { password: 'pw-secret' }, as('ana'))).status, 400)
      assert.equal((await app.send('DELETE', '/users/9', undefined, as('ana'))).status, 404)
      assert.equal((await app.get('/users')).status, 401)
      await eventually(() => assert.equal(entries.length, 3))
      assert.deepEqual(
        entries.map(({ action, user, status, body }) => [action, user, status, body]),
        [
          ['user.create', null, 401, null],
          ['user.create', 'Ana', 400, null],
          ['user.delete', 'Ana', 404, null],
        ],
      )
    },
    'batches of ten, and the rest after a while': async (start) => {
      const calls: Entry[][] = []
      const app = await start({
        store: async (entries: Entry[]) => {
          await sleep(300)
          calls.push(entries)
        },
      })
      const began = Date.now()
      assert.equal((await create(app, 'u0')).status, 201)
      assert.ok(Date.now() - began < 250)
      for (let n = 1; n < 12; n++) await create(app, `u${n}`)
      await eventually(() => assert.equal(calls.flat().length, 12))
      assert.deepEqual(
        calls.flat().map(({ body }) => body.name),
        Array.from({ length: 12 }, (_, n) => `u${n}`),
      )
      assert.ok(calls.length >= 2 && calls.length <= 4, `${calls.length} calls`)
    },
    'what waits is stored when the app closes': async (start) => {
      const entries: Entry[] = []
      const app = await start({
        store: async (batch: Entry[]) => {
          await sleep(100)
          entries.push(...batch)
        },
      })
      await create(app, 'Bo')
      await app.close()
      assert.equal(entries.length, 1)
    },
    'a failure loses nothing': async (start) => {
      let failures = 1
      const calls: Entry[][] = []
      const app = await start({
        store: async (batch: Entry[]) => {
          if (failures-- > 0) throw new Error('disk full')
          calls.push(batch)
        },
      })
      await create(app, 'first')
      await sleep(300)
      await create(app, 'second')
      await eventually(() => assert.equal(calls.flat().length, 2))
      assert.deepEqual(
        calls.flat().map(({ body }) => body.name),
        ['first', 'second'],
      )
      assert.ok(app.logs().length > 0)
      assert.ok(!app.logs().includes('pw-secret'))
    },
  },
})
