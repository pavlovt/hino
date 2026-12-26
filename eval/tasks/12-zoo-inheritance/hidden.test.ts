import { strict as assert } from 'node:assert'
import { as, hidden } from '../../src/hidden.js'

export default hidden({
  level: 'medium',
  feature: 'inherited routes and guards',
  pages: ['controllers', 'guards'],
  deps: () => ({ users: { ana: { name: 'Ana', keeper: false }, kim: { name: 'Kim', keeper: true } } }),
  tests: {
    'each collection has its entries': async (start) => {
      const app = await start()
      for (const name of ['Tom', 'Amy']) {
        for (const path of ['/cats', '/plants']) {
          assert.equal((await app.send('POST', path, { name }, as('ana'))).status, 201)
        }
      }
      const tom = { id: 1, name: 'Tom', addedBy: 'Ana' }
      const amy = { id: 2, name: 'Amy', addedBy: 'Ana' }
      assert.deepEqual((await app.get('/cats', as('ana'))).body, [amy, tom])
      assert.deepEqual((await app.get('/plants', as('ana'))).body, [tom, amy])
      assert.equal((await app.send('DELETE', '/cats/1', undefined, as('kim'))).status, 204)
      assert.equal((await app.send('DELETE', '/cats/1', undefined, as('kim'))).status, 404)
      assert.deepEqual((await app.get('/cats', as('ana'))).body, [amy])
      assert.equal((await app.get('/plants', as('ana'))).body.length, 2)
      assert.equal((await app.send('POST', '/cats', { name: '' }, as('ana'))).status, 400)
    },
    // The mistake: a guard on the base class or the base method that the subclass's own route lacks.
    'every route has its rule, those of the subclass too': async (start) => {
      const app = await start()
      await app.send('POST', '/plants', { name: 'Fern' }, as('kim'))
      await app.send('POST', '/cats', { name: 'Tom' }, as('kim'))
      const status = async (method: string, path: string, headers = {}) =>
        (await app.send(method, path, method === 'POST' ? { name: 'x' } : undefined, headers)).status
      for (const [method, path] of [
        ['GET', '/cats'],
        ['GET', '/plants'],
        ['POST', '/cats'],
        ['POST', '/plants'],
        ['DELETE', '/cats/1'],
        ['DELETE', '/plants/1'],
        ['POST', '/plants/1/water'],
      ] as const) {
        assert.equal(await status(method, path), 401, `${method} ${path}`)
        assert.equal(await status(method, path, as('eve')), 401, `${method} ${path}`)
      }
      for (const [method, path] of [
        ['DELETE', '/cats/1'],
        ['DELETE', '/plants/1'],
        ['POST', '/plants/1/water'],
      ] as const) {
        assert.equal(await status(method, path, as('ana')), 403, `${method} ${path}`)
      }
      assert.equal(await status('POST', '/cats/1/water', as('kim')), 404)
    },
    'plants are watered, and the season is for everybody': async (start) => {
      const app = await start()
      await app.send('POST', '/plants', { name: 'Fern' }, as('kim'))
      await app.send('POST', '/plants/1/water', undefined, as('kim'))
      const second = await app.send('POST', '/plants/1/water', undefined, as('kim'))
      assert.equal(second.status, 200)
      assert.deepEqual(second.body, { id: 1, watered: 2 })
      assert.equal((await app.send('POST', '/plants/7/water', undefined, as('kim'))).status, 404)
      const season = await app.get('/plants/season')
      assert.equal(season.status, 200)
      assert.deepEqual(season.body, { season: 'spring' })
    },
  },
})
