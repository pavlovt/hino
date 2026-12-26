import { strict as assert } from 'node:assert'
import { type App, as, hidden } from '../../src/hidden.js'

const add = (app: App, token: string, title: string, text = 'text') =>
  app.send('POST', '/notes', { title, text }, as(token))
const list = async (app: App, token: string, query = '') => {
  const answer = await app.get(`/notes${query}`, as(token))
  assert.equal(answer.status, 200, answer.text)
  return {
    titles: answer.body.items.map(({ title }: { title: string }) => title),
    next: answer.body.nextCursor,
    items: answer.body.items,
  }
}

export default hidden({
  level: 'hard',
  feature: 'cursor pages of rows that belong to somebody',
  pages: ['repositories', 'auth'],
  deps: () => ({ users: { ana: 'Ana', bo: 'Bo' } }),
  tests: {
    'pages, the newest first': async (start) => {
      const app = await start()
      for (let n = 1; n <= 5; n++) await add(app, 'ana', `n${n}`)
      const first = await list(app, 'ana', '?limit=2')
      assert.deepEqual(first.items, [
        { id: 5, title: 'n5' },
        { id: 4, title: 'n4' },
      ])
      await add(app, 'ana', 'n6')
      await app.send('DELETE', '/notes/4', undefined, as('ana'))
      const second = await list(app, 'ana', `?limit=2&cursor=${encodeURIComponent(first.next)}`)
      assert.deepEqual(second.titles, ['n3', 'n2'])
      const third = await list(app, 'ana', `?limit=2&cursor=${encodeURIComponent(second.next)}`)
      assert.deepEqual([third.titles, third.next], [['n1'], null])
      assert.equal((await list(app, 'ana')).titles.length, 5)
      for (const query of ['limit=0', 'limit=51', 'limit=x', 'cursor=nonsense']) {
        assert.equal((await app.get(`/notes?${query}`, as('ana'))).status, 400, query)
      }
    },
    // The mistake: one of the routes, or the cursor of another user, reaches a note of somebody else.
    'nobody sees the notes of another': async (start) => {
      const app = await start()
      for (let n = 1; n <= 3; n++) await add(app, 'ana', `secret ${n}`)
      await add(app, 'bo', 'mine')
      const { next } = await list(app, 'ana', '?limit=1')
      assert.deepEqual((await list(app, 'bo')).titles, ['mine'])
      assert.deepEqual((await list(app, 'bo', '?q=secret')).titles, [])
      assert.deepEqual((await list(app, 'bo', `?cursor=${encodeURIComponent(next)}`)).titles, [])
      const strange = await app.get('/notes/1', as('bo'))
      const missing = await app.get('/notes/99', as('bo'))
      assert.deepEqual([strange.status, strange.body.title], [404, missing.body.title])
      // The id that was asked for may be in the text.
      assert.equal(strange.body.detail?.replace('1', '99'), missing.body.detail)
      assert.equal((await app.send('DELETE', '/notes/1', undefined, as('bo'))).status, 404)
      assert.deepEqual((await app.get('/notes/1', as('ana'))).body, {
        id: 1,
        title: 'secret 1',
        text: 'text',
      })
      for (const [method, path] of [
        ['GET', '/notes'],
        ['GET', '/notes/1'],
        ['DELETE', '/notes/1'],
      ] as const) {
        assert.equal((await app.send(method, path)).status, 401)
      }
    },
    'a title is there once for each user': async (start) => {
      const app = await start()
      const made = await add(app, 'ana', 'plan', 'x')
      assert.equal(made.status, 201)
      assert.deepEqual(made.body, { id: 1, title: 'plan', text: 'x' })
      const again = await add(app, 'ana', 'plan')
      assert.equal(again.status, 409)
      assert.equal(again.body.detail, 'You have a note with this title')
      assert.ok(!again.text.includes('notes_owner'))
      assert.equal((await add(app, 'bo', 'plan')).status, 201)
      assert.equal((await add(app, 'bo', '')).status, 400)
    },
    'a search takes its text as it is': async (start) => {
      const app = await start()
      for (const title of ['100% wool', '100 sheep', 'snake_case', 'snakes case', "Bo's"])
        await add(app, 'ana', title)
      assert.deepEqual((await list(app, 'ana', '?q=WOOL')).titles, ['100% wool'])
      assert.deepEqual((await list(app, 'ana', `?q=${encodeURIComponent('100%')}`)).titles, ['100% wool'])
      assert.deepEqual((await list(app, 'ana', '?q=e_c')).titles, ['snake_case'])
      assert.deepEqual((await list(app, 'ana', `?q=${encodeURIComponent("o's")}`)).titles, ["Bo's"])
      const page = await list(app, 'ana', '?q=snake&limit=1')
      assert.deepEqual(
        (await list(app, 'ana', `?q=snake&limit=1&cursor=${encodeURIComponent(page.next)}`)).titles,
        ['snake_case'],
      )
    },
  },
})
