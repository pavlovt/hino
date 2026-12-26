import { strict as assert } from 'node:assert'
import { as, hidden } from '../../src/hidden.js'

const ref = '#/components/schemas/Product'

export default hidden({
  level: 'easy',
  feature: 'OpenAPI',
  pages: ['openapi'],
  tests: {
    'the routes work': async (start) => {
      const app = await start()
      const tea = { id: 1, name: 'tea', price: 4 }
      assert.deepEqual((await app.get('/products')).body, [tea])
      assert.deepEqual((await app.get('/products?max=3')).body, [])
      assert.equal((await app.get('/products?max=cheap')).status, 400)
      assert.deepEqual((await app.get('/products/1')).body, tea)
      assert.equal((await app.get('/products/9')).status, 404)
      const pie = { name: 'pie', price: 9 }
      assert.equal((await app.send('POST', '/products', pie)).status, 401)
      const added = await app.send('POST', '/products', pie, as('staff'))
      assert.equal(added.status, 201)
      assert.deepEqual(added.body, { id: 2, ...pie })
      assert.equal((await app.send('POST', '/products', { ...pie, price: 0 }, as('staff'))).status, 400)
      assert.deepEqual((await app.get('/products/internal/count')).body, { count: 2 })
    },
    'the document describes them': async (start) => {
      const app = await start()
      const answer = await app.get('/openapi.json')
      assert.equal(answer.status, 200)
      const document = answer.body
      assert.match(document.openapi, /^3\.1/)
      assert.equal(document.info.title, 'Catalogue')
      assert.equal(document.info.version, '2.1.0')
      assert.deepEqual(Object.keys(document.components.schemas.Product.properties).sort(), [
        'id',
        'name',
        'price',
      ])
      assert.deepEqual(Object.keys(document.paths).sort(), ['/products', '/products/{id}'])

      const one = document.paths['/products/{id}'].get
      assert.equal(one.summary, 'One product')
      assert.equal(one.responses['200'].content['application/json'].schema.$ref, ref)
      assert.ok(one.responses['404'])
      const { get: list, post: add } = document.paths['/products']
      assert.equal(list.responses['200'].content['application/json'].schema.items.$ref, ref)
      assert.ok(
        list.parameters.some((parameter: any) => parameter.name === 'max' && parameter.in === 'query'),
      )
      assert.equal(add.responses['201'].content['application/json'].schema.$ref, ref)
      assert.ok(add.requestBody.content['application/json'].schema)
    },
    'the document says where a token is needed': async (start) => {
      const app = await start()
      const { paths, components, security } = (await app.get('/openapi.json')).body
      assert.equal(components.securitySchemes.bearer.scheme, 'bearer')
      assert.deepEqual(paths['/products'].post.security ?? security, [{ bearer: [] }])
      assert.ok(paths['/products'].post.responses['401'])
      for (const open of [paths['/products'].get, paths['/products/{id}'].get]) {
        assert.equal((open.security ?? security ?? []).length, 0)
      }
    },
  },
})
