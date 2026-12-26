import { strict as assert } from 'node:assert'
import { eventually, hidden, sleep } from '../../src/hidden.js'

export default hidden({
  level: 'easy',
  feature: 'a schedule',
  pages: ['jobs'],
  deps: () => ({ beat: async () => {} }),
  tests: {
    'the purge removes what has ended, and nothing else': async (start) => {
      const app = await start()
      const open = (seconds: unknown) => app.send('POST', '/sessions', { user: 'ana', seconds })
      const first = await open(0)
      assert.equal(first.status, 201)
      assert.equal(typeof first.body.id, 'string')
      await open(0)
      await open(3600)
      assert.equal((await open(-1)).status, 400)
      assert.deepEqual((await app.get('/sessions')).body, { kept: 3 })
      await sleep(5)
      await app.job('purge-sessions')
      assert.deepEqual((await app.get('/sessions')).body, { kept: 1 })
    },
    'both jobs are listed': async (start) => {
      const app = await start()
      assert.deepEqual((await app.get('/jobs')).body, [
        { name: 'purge-sessions', schedule: '0 3 * * *' },
        { name: 'heartbeat', schedule: 100 },
      ])
    },
    'the heart beats, goes on after a failure, and stops with the app': async (start) => {
      let beats = 0
      const app = await start({
        beat: async () => {
          if (++beats === 1) throw new Error('missed a beat')
        },
      })
      await eventually(() => assert.ok(beats >= 3))
      assert.match(app.logs(), /missed a beat/)
      await app.close()
      const last = beats
      await sleep(300)
      assert.equal(beats, last)
    },
    'a slow beat has no other beside it': async (start) => {
      let running = 0
      let most = 0
      let beats = 0
      await start({
        beat: async () => {
          beats++
          most = Math.max(most, ++running)
          await sleep(250)
          running--
        },
      })
      await eventually(() => assert.ok(beats >= 2))
      assert.equal(most, 1)
    },
  },
})
