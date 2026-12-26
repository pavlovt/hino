import { strict as assert } from 'node:assert'
import { hidden, sleep } from '../../src/hidden.js'

function world(pause = 10) {
  const values = new Map<string, number>()
  return {
    render: async (month: string) => `report of ${month}`,
    read: async (counter: string) => {
      const value = values.get(counter) ?? 0
      await sleep(pause)
      return value
    },
    write: async (counter: string, value: number) => {
      await sleep(pause)
      values.set(counter, value)
    },
  }
}

export default hidden({
  level: 'medium',
  feature: 'locks',
  pages: ['locks'],
  deps: () => world(),
  tests: {
    'a report is rendered for one at a time': async (start) => {
      const rendered: string[] = []
      const app = await start({
        render: async (month: string) => {
          rendered.push(month)
          await sleep(400)
          return `report of ${month}`
        },
      })
      const first = app.send('POST', '/reports/2026-01')
      const other = app.send('POST', '/reports/2026-02')
      await sleep(100)
      const began = Date.now()
      assert.equal((await app.send('POST', '/reports/2026-01')).status, 409)
      assert.ok(Date.now() - began < 250)
      assert.equal((await first).status, 201)
      assert.deepEqual((await first).body, { month: '2026-01', report: 'report of 2026-01' })
      assert.equal((await other).status, 201)
      assert.deepEqual(rendered.sort(), ['2026-01', '2026-02'])
      assert.equal((await app.send('POST', '/reports/2026-01')).status, 201)
      for (const month of ['january', '2026-13', '2026-1']) {
        assert.equal((await app.send('POST', `/reports/${month}`)).status, 400)
      }
    },
    'a failure leaves nothing locked': async (start) => {
      let down = true
      const app = await start({
        render: async () => {
          if (down) throw new Error('printer on fire')
          return 'ok'
        },
      })
      const failed = await app.send('POST', '/reports/2026-01')
      assert.equal(failed.status, 500)
      assert.ok(!failed.text.includes('fire'))
      down = false
      assert.equal((await app.send('POST', '/reports/2026-01')).status, 201)
    },
    // The mistake: a lost update.
    'no increment is lost': async (start) => {
      const app = await start()
      const answers = await Promise.all(
        [1, 2, 3, 4, 5].map((by) => app.send('POST', '/counters/visits/increments', { by })),
      )
      assert.deepEqual(
        answers.map(({ status }) => status),
        [201, 201, 201, 201, 201],
      )
      assert.deepEqual((await app.get('/counters/visits')).body, { value: 15 })
      assert.equal(new Set(answers.map(({ body }) => body.value)).size, 5)
      assert.equal((await app.get('/counters/other')).body.value, 0)
      assert.equal((await app.send('POST', '/counters/visits/increments', { by: 0 })).status, 400)
    },
  },
})
