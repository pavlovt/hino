import { strict as assert } from 'node:assert'
import { hidden, sleep } from '../../src/hidden.js'

interface Product {
  id: number
  name: string
  category: string
  price: number
}
/** A database that counts its reads, with a pause in each call. */
function database(pause = 30) {
  const rows = new Map<number, Product>([
    [1, { id: 1, name: 'Assam', category: 'tea', price: 4 }],
    [2, { id: 2, name: 'Sencha', category: 'tea', price: 6 }],
  ])
  const reads: string[] = []
  return {
    reads,
    deps: {
      find: async (id: number) => {
        reads.push(`find ${id}`)
        const row = rows.get(id) ?? null
        await sleep(pause)
        return row
      },
      inCategory: async (category: string) => {
        reads.push(`category ${category}`)
        const found = [...rows.values()].filter((row) => row.category === category)
        await sleep(pause)
        return found
      },
      save: async (product: Product) => {
        await sleep(pause)
        rows.set(product.id, product)
        await sleep(pause)
      },
    },
  }
}

export default hidden({
  level: 'medium',
  feature: 'a cache with tags',
  pages: ['cache'],
  deps: () => database().deps,
  tests: {
    'one read serves many requests': async (start) => {
      const { deps, reads } = database()
      const app = await start(deps)
      const answers = await Promise.all([1, 1, 1, 2].map((id) => app.get(`/products/${id}`)))
      assert.deepEqual(answers[2]!.body, { id: 1, name: 'Assam', category: 'tea', price: 4 })
      await Promise.all([app.get('/products?category=tea'), app.get('/products?category=tea')])
      assert.equal((await app.get('/products?category=tea')).body.length, 2)
      assert.deepEqual(reads.sort(), ['category tea', 'find 1', 'find 2'])
      assert.equal((await app.get('/products')).status, 400)
    },
    'what does not exist is remembered': async (start) => {
      const { deps, reads } = database()
      const app = await start(deps)
      for (let n = 0; n < 3; n++) assert.equal((await app.get('/products/9')).status, 404)
      assert.deepEqual(reads, ['find 9'])
      const change = { name: 'x', category: 'y', price: 1 }
      assert.equal((await app.send('PUT', '/products/9', change)).status, 404)
    },
    // The mistakes: only the product is dropped, or only the new category.
    'after a change every answer is new': async (start) => {
      const { deps, reads } = database()
      const app = await start(deps)
      for (const path of [
        '/products/1',
        '/products/2',
        '/products?category=tea',
        '/products?category=coffee',
      ])
        await app.get(path)
      reads.length = 0
      const changed = { name: 'Kona', category: 'coffee', price: 9 }
      assert.equal((await app.send('PUT', '/products/1', changed)).status, 204)
      assert.deepEqual((await app.get('/products/1')).body, { id: 1, ...changed })
      assert.deepEqual((await app.get('/products?category=coffee')).body, [{ id: 1, ...changed }])
      assert.equal((await app.get('/products?category=tea')).body.length, 1)
      await app.get('/products/2')
      assert.ok(!reads.includes('find 2'))
    },
    // The mistake: the entry is dropped before the write, and a request in between keeps the old value.
    'a read during the write leaves nothing old': async (start) => {
      const { deps } = database(60)
      const app = await start(deps)
      await app.get('/products/1')
      await app.get('/products?category=tea')
      const change = app.send('PUT', '/products/1', { name: 'Assam', category: 'tea', price: 5 })
      for (let n = 0; n < 4; n++) {
        await sleep(20)
        await Promise.all([app.get('/products/1'), app.get('/products?category=tea')])
      }
      await change
      assert.equal((await app.get('/products/1')).body.price, 5)
      assert.equal((await app.get('/products?category=tea')).body[0].price, 5)
    },
    'a failure is not remembered': async (start) => {
      let down = true
      const { deps } = database()
      const app = await start({
        ...deps,
        find: async (id: number) => {
          if (down) throw new Error('db down')
          return deps.find(id)
        },
      })
      assert.equal((await app.get('/products/1')).status, 500)
      down = false
      assert.equal((await app.get('/products/1')).status, 200)
    },
  },
})
