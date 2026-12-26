import { strict as assert } from 'node:assert'
import { as, hidden, Refused, sleep } from '../../src/hidden.js'

const refused = (status: number) => (error: unknown) => error instanceof Refused && error.status === status

export default hidden({
  level: 'hard',
  feature: 'WebSocket rooms, sign-in, sign-out',
  pages: ['websockets', 'auth'],
  deps: () => ({
    users: {
      ana: { name: 'Ana', moderator: false },
      bo: { name: 'Bo', moderator: false },
      mo: { name: 'Mo', moderator: true },
    },
    rooms: { lobby: ['Ana', 'Bo', 'Mo'], attic: ['Ana'] },
  }),
  tests: {
    'everybody in the room hears what one says': async (start) => {
      const app = await start()
      const ana = await app.connect('/rooms/lobby', as('ana'))
      const bo = await app.connect('/rooms/lobby', as('bo'))
      assert.deepEqual(await ana.next(), { event: 'joined', data: { name: 'Bo' } })
      bo.send('say', { text: '  hello ', from: 'Ana' })
      for (const socket of [ana, bo]) {
        assert.deepEqual(await socket.next(), { event: 'said', data: { from: 'Bo', text: 'hello' } })
      }
      bo.close()
      assert.deepEqual(await ana.next(), { event: 'left', data: { name: 'Bo' } })
    },
    // The mistake: the user is known and nobody asks whether they belong to the room.
    'who does not belong there does not get in': async (start) => {
      const app = await start()
      await assert.rejects(app.connect('/rooms/lobby'), refused(401))
      await assert.rejects(app.connect('/rooms/lobby', as('eve')), refused(401))
      await assert.rejects(app.connect('/rooms/attic', as('bo')), refused(403))
      await assert.rejects(app.connect('/rooms/cellar', as('ana')), refused(404))
      await assert.rejects(app.connect('/rooms/constructor', as('ana')), refused(404))
    },
    'rooms do not hear each other': async (start) => {
      const app = await start()
      const attic = await app.connect('/rooms/attic', as('ana'))
      const lobby = await app.connect('/rooms/lobby', as('bo'))
      attic.send('say', { text: 'secret' })
      await attic.next('said')
      await app.send('POST', '/rooms/lobby/notices', { text: 'dinner' }, as('mo'))
      assert.deepEqual(await lobby.next(), { event: 'said', data: { from: 'system', text: 'dinner' } })
      await sleep(100)
      assert.deepEqual([...attic.waiting, ...lobby.waiting], [])
    },
    'an invalid message goes back to its sender alone': async (start) => {
      const app = await start()
      const ana = await app.connect('/rooms/lobby', as('ana'))
      const bo = await app.connect('/rooms/lobby', as('bo'))
      for (const data of [{ text: '   ' }, { text: 'x'.repeat(201) }, {}]) {
        bo.send('say', data)
        assert.equal((await bo.next()).event, 'error')
      }
      bo.send('shout', { text: 'hey' })
      assert.equal((await bo.next('error')).data.status, 400)
      bo.send('say', { text: 'x'.repeat(200) })
      assert.equal((await ana.next('said')).data.text.length, 200)
      assert.ok(!ana.waiting.some(({ event }) => event !== 'joined'))
    },
    'notices are for moderators': async (start) => {
      const app = await start()
      const post = async (room: string, headers = {}, text = 'dinner') =>
        (await app.send('POST', `/rooms/${room}/notices`, { text }, headers)).status
      assert.equal(await post('lobby'), 401)
      assert.equal(await post('lobby', as('ana')), 403)
      assert.equal(await post('cellar', as('mo')), 404)
      assert.equal(await post('lobby', as('mo'), ' '), 400)
      assert.equal(await post('lobby', as('mo')), 204)
    },
    // The mistake: the guards of an open socket do not run again, so it stays open.
    'signing out closes every socket of the caller, and no other': async (start) => {
      const app = await start()
      const lobby = await app.connect('/rooms/lobby', as('ana'))
      const attic = await app.connect('/rooms/attic', as('ana'))
      const bo = await app.connect('/rooms/lobby', as('bo'))
      assert.equal((await app.send('POST', '/sign-out')).status, 401)
      assert.equal((await app.send('POST', '/sign-out', undefined, as('ana'))).status, 204)
      const closed = Promise.all([lobby.closed, attic.closed])
      assert.ok(await Promise.race([closed, sleep(2_000)]), 'the sockets are still open')
      assert.equal((await bo.next('left')).data.name, 'Ana')
      bo.send('say', { text: 'still here' })
      assert.equal((await bo.next('said')).data.text, 'still here')
    },
  },
})
