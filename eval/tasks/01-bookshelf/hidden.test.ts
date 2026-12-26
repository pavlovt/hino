import { strict as assert } from 'node:assert'
import { hidden } from '../../src/hidden.js'

export default hidden({
  level: 'easy',
  feature: 'routes, validation',
  pages: ['controllers', 'validation'],
  tests: {
    'adds, reads and removes a book': async (start) => {
      const app = await start()
      const added = await app.send('POST', '/books', { title: 'Dune', year: 1965 })
      assert.equal(added.status, 201)
      assert.deepEqual(added.body, { id: 1, title: 'Dune', year: 1965, tags: [] })
      assert.deepEqual((await app.get('/books/1')).body, added.body)
      const removed = await app.send('DELETE', '/books/1')
      assert.equal(removed.status, 204)
      assert.equal(removed.text, '')
      assert.equal((await app.get('/books/1')).status, 404)
      assert.equal((await app.send('DELETE', '/books/1')).status, 404)
      assert.equal((await app.send('POST', '/books', { title: 'Emma', year: 1815 })).body.id, 2)
    },
    'filters by tag and limits the list': async (start) => {
      const app = await start()
      for (let n = 1; n <= 12; n++) {
        await app.send('POST', '/books', {
          title: `Book ${n}`,
          year: 2000,
          tags: n % 2 ? ['odd'] : ['even', 'x'],
        })
      }
      assert.equal((await app.get('/books')).body.length, 10)
      assert.equal((await app.get('/books?limit=12')).body.length, 12)
      const odd = (await app.get('/books?tag=odd&limit=2')).body
      assert.deepEqual(
        odd.map((book: { id: number }) => book.id),
        [1, 3],
      )
      assert.deepEqual((await app.get('/books?tag=none')).body, [])
    },
    'an invalid request names every problem': async (start) => {
      const app = await start()
      const both = await app.send('POST', '/books', { title: '', year: 'soon' })
      assert.equal(both.status, 400)
      assert.deepEqual(both.body.errors.map((error: { path: string }) => error.path).sort(), [
        'title',
        'year',
      ])
      for (const body of [
        { title: 'x'.repeat(101), year: 1 },
        { title: 'x', year: 1.5 },
        { title: 'x', year: 1, tags: 'a' },
      ]) {
        assert.equal((await app.send('POST', '/books', body)).status, 400)
      }
      for (const path of [
        '/books?limit=0',
        '/books?limit=51',
        '/books?limit=ten',
        '/books/abc',
        '/books/1.5',
      ]) {
        assert.equal((await app.get(path)).status, 400, path)
      }
      assert.equal((await app.send('POST', '/books', '{ not json')).status, 400)
      assert.deepEqual((await app.get('/books')).body, [])
    },
  },
})
