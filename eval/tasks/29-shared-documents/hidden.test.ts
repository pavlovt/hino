import { strict as assert } from 'node:assert'
import { type App, as, eventually, hidden, sleep } from '../../src/hidden.js'

const make = async (app: App) => {
  const made = await app.send('POST', '/documents', { title: 'Plan', text: 'one' }, as('ana'))
  assert.equal(made.status, 201)
  return made.body
}
const share = async (app: App, name: string, role: string, by = 'ana') =>
  (await app.send('PUT', `/documents/1/people/${name}`, { role }, as(by))).status
const change = (app: App, by: string, text: string, version?: number) =>
  app.send(
    'PUT',
    '/documents/1',
    { title: 'Plan', text },
    {
      ...as(by),
      ...(version === undefined ? {} : { 'if-match': `"${version}"` }),
    },
  )

async function follow(app: App, token: string) {
  // Not waited for: an answer may begin with its first event.
  const stream = { status: 0, text: '', ended: false }
  void (async () => {
    const response = await app.fetch('/documents/1/changes', { headers: as(token) })
    stream.status = response.status
    const reader = response.body?.getReader()
    for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
      stream.text += Buffer.from(part.value).toString()
    }
    stream.ended = true
  })().catch(() => {
    stream.ended = true
  })
  await sleep(250)
  return stream
}

export default hidden({
  level: 'hard',
  feature: 'versions, sharing, a live stream that ends with the access',
  pages: ['permissions', 'streaming', 'concurrency'],
  deps: () => ({ users: { ana: 'Ana', bo: 'Bo', cy: 'Cy' } }),
  tests: {
    'a change is made from the version that was seen': async (start) => {
      const app = await start()
      assert.deepEqual(await make(app), { id: 1, title: 'Plan', text: 'one', version: 1, owner: 'Ana' })
      const read = await app.get('/documents/1', as('ana'))
      assert.equal(read.headers.get('etag'), '"1"')
      assert.equal((await change(app, 'ana', 'x')).status, 428)
      const changed = await change(app, 'ana', 'two', 1)
      assert.equal(changed.status, 200)
      assert.deepEqual(changed.body, { id: 1, title: 'Plan', text: 'two', version: 2, owner: 'Ana' })
      // The mistake: a lost update.
      assert.equal((await change(app, 'ana', 'late', 1)).status, 412)
      const both = await Promise.all([change(app, 'ana', 'a', 2), change(app, 'ana', 'b', 2)])
      assert.deepEqual(both.map(({ status }) => status).sort(), [200, 412])
      assert.equal((await app.get('/documents/1', as('ana'))).body.version, 3)
      assert.equal(
        (await app.send('PUT', '/documents/1', { title: '', text: '' }, { ...as('ana'), 'if-match': '"3"' }))
          .status,
        400,
      )
    },
    // The mistake: one of the routes tells a stranger that the document is there.
    'a stranger cannot tell that it is there': async (start) => {
      const app = await start()
      await make(app)
      const all = async (headers: Record<string, string>, id = 1) => [
        (await app.get(`/documents/${id}`, headers)).status,
        (
          await app.send(
            'PUT',
            `/documents/${id}`,
            { title: 'a', text: 'b' },
            { ...headers, 'if-match': '"1"' },
          )
        ).status,
        (await app.send('PUT', `/documents/${id}/people/Bo`, { role: 'writer' }, headers)).status,
        (await app.send('DELETE', `/documents/${id}/people/Bo`, undefined, headers)).status,
        (await app.get(`/documents/${id}/changes`, headers)).status,
      ]
      assert.deepEqual(await all(as('bo')), [404, 404, 404, 404, 404])
      assert.deepEqual(await all(as('ana'), 7), [404, 404, 404, 404, 404])
      assert.deepEqual(await all({}), [401, 401, 401, 401, 401])
      assert.equal((await change(app, 'bo', 'x')).status, 404)
    },
    'readers read, writers write, the owner shares': async (start) => {
      const app = await start()
      await make(app)
      assert.equal(await share(app, 'Bo', 'reader'), 204)
      assert.equal((await app.get('/documents/1', as('bo'))).status, 200)
      assert.equal((await change(app, 'bo', 'x', 1)).status, 403)
      assert.equal(await share(app, 'Cy', 'reader', 'bo'), 403)
      assert.equal(await share(app, 'Bo', 'king'), 400)
      assert.equal(await share(app, 'Bo', 'writer'), 204)
      assert.equal((await change(app, 'bo', 'x', 1)).status, 200)
      assert.equal(await share(app, 'Cy', 'reader', 'bo'), 403)
      const removed = await app.send('DELETE', '/documents/1/people/Bo', undefined, as('ana'))
      assert.equal(removed.status, 204)
      assert.equal((await app.get('/documents/1', as('bo'))).status, 404)
    },
    // The mistake: access is checked when the stream opens and never again.
    'a stream tells of changes and ends with the access': async (start) => {
      const app = await start()
      await make(app)
      await share(app, 'Bo', 'reader')
      const ana = await follow(app, 'ana')
      const bo = await follow(app, 'bo')
      await change(app, 'ana', 'two', 1)
      for (const stream of [ana, bo]) {
        await eventually(() => {
          assert.equal(stream.status, 200)
          assert.match(stream.text, /event: ?changed/)
          assert.match(stream.text, /data: ?\{"version":2,"by":"Ana"\}/)
        })
      }
      await app.send('DELETE', '/documents/1/people/Bo', undefined, as('ana'))
      await eventually(() => assert.ok(bo.ended, 'the stream is still open'), 1_500)
      await change(app, 'ana', 'three', 2)
      await eventually(() => assert.match(ana.text, /"version":3/))
      assert.ok(!bo.text.includes('"version":3'))
      assert.ok(!ana.ended)
    },
  },
})
