import { Controller, UseGuards } from 'hinojs'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { AccountantsOnly, CrudController, Notes, options } from './app.js'

const as = (name: string) => ({ headers: { authorization: `Bearer token-of-${name}` } })

test('both controllers have the routes of the base, and count is open', async () => {
  const app = await createTestApp(options)
  expect(await (await app.request('/notes/count')).json()).toEqual({ count: 1 })
  expect(await (await app.request('/invoices/count')).json()).toEqual({ count: 1 })
  expect((await app.request('/notes')).status).toBe(401)
})

test('a record of somebody else does not exist', async () => {
  const app = await createTestApp(options)
  expect((await app.request('/notes/1', as('ada'))).status).toBe(200)
  expect((await app.request('/notes/1', as('bob'))).status).toBe(404)
  expect((await app.request('/notes/1', { ...as('bob'), method: 'DELETE' })).status).toBe(404)
})

test('the subclass guard applies to the inherited routes', async () => {
  const app = await createTestApp(options)
  expect((await app.request('/invoices', as('bob'))).status).toBe(403)
  expect((await app.request('/invoices', as('ada'))).status).toBe(200)
})

test('a guarded subclass that does not say what an open route of its base is does not start', async () => {
  @Controller('drafts')
  @UseGuards(AccountantsOnly)
  class DraftController extends CrudController {
    protected readonly store = new Notes()
  }
  await expect(createTestApp({ ...options, controllers: [DraftController] })).rejects.toThrow(/Public/)
})
