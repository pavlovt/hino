import { strict as assert } from 'node:assert'
import { hidden, sleep } from '../../src/hidden.js'

/** Deps that write down when each call begins and ends. */
function world(fail?: string) {
  const did: string[] = []
  const step = (verb: string) => async (what: string) => {
    did.push(`${verb} ${what}`)
    await sleep(20)
    if (`${verb} ${what}` === fail) throw new Error(`cannot ${fail}`)
    did.push(`${verb} ${what} done`)
  }
  return { did, deps: { open: step('open'), close: step('close'), ping: async () => {} } }
}

export default hidden({
  level: 'easy',
  feature: 'lifecycle, health, access log',
  pages: ['lifecycle'],
  deps: () => world().deps,
  tests: {
    'opens in order and closes the other way round': async (start) => {
      const { did, deps } = world()
      const app = await start(deps)
      assert.deepEqual(did, ['open database', 'open database done', 'open cache', 'open cache done'])
      did.length = 0
      await app.close()
      assert.deepEqual(did, ['close cache', 'close cache done', 'close database', 'close database done'])
    },
    'what was open is closed when the start fails': async (start) => {
      const { did, deps } = world('open cache')
      await assert.rejects(start(deps), /cannot open cache/)
      assert.ok(did.includes('close database done'))
    },
    'alive and ready are two questions': async (start) => {
      let up = true
      let pings = 0
      const app = await start({
        ping: async () => {
          pings++
          if (!up) throw new Error('no route to db.internal:5432')
        },
      })
      assert.equal((await app.get('/alive')).status, 200)
      assert.equal(pings, 0)
      assert.equal((await app.get('/ready')).status, 200)
      up = false
      const down = await app.get('/ready')
      assert.equal(down.status, 503)
      assert.ok(!down.text.includes('db.internal'))
      assert.match(app.logs(), /db\.internal/)
      assert.equal((await app.get('/alive')).status, 200)
    },
    'one line for each visit': async (start) => {
      const app = await start()
      await app.get('/visits')
      assert.deepEqual((await app.get('/visits')).body, { visits: 2 })
      await app.get('/alive')
      await app.get('/ready')
      await sleep(20)
      const lines = app.logs().split('\n')
      const visits = lines.filter((line) => line.includes('/visits'))
      assert.equal(visits.length, 2)
      assert.ok(visits.every((line) => line.includes('GET') && line.includes('200')))
      assert.ok(!lines.some((line) => line.includes('/alive') || line.includes('/ready')))
    },
  },
})
