import type { StandardSchemaV1 } from '@standard-schema/spec'
import { buildSchema } from 'graphql'
import { describe, expect, expectTypeOf, test } from 'vitest'
import { z } from 'zod'
import { graphql } from '../../src/graphql/index.js'
import {
  BadRequestException,
  type CheckValueOptions,
  Controller,
  checkValue,
  checkValueAsync,
  createApp,
  Injectable,
  Post,
  ValidationException,
} from '../../src/index.js'

const Order = z.object({
  address: z.object({ postcode: z.string().min(4) }),
  lines: z.array(z.object({ quantity: z.number().default(1) })),
})

/** What a check throws. */
function thrownBy(schema: StandardSchemaV1, value: unknown, options?: CheckValueOptions) {
  try {
    checkValue(schema, value, options)
  } catch (error) {
    return error as ValidationException
  }
  throw new Error('It passed')
}

const Slow = z.string().refine(async (text) => text !== 'taken', 'Taken')

describe('checkValue()', () => {
  test('returns what the schema makes of the value, with its type', () => {
    const order = checkValue(Order, { address: { postcode: '1000', more: 1 }, lines: [{}] })
    expect(order).toEqual({ address: { postcode: '1000' }, lines: [{ quantity: 1 }] })
    expectTypeOf(order).toEqualTypeOf<{ address: { postcode: string }; lines: { quantity: number }[] }>()
    // The arguments of GraphQL are objects without a prototype.
    expect(checkValue(z.object({ a: z.number() }), Object.assign(Object.create(null), { a: 1 }))).toEqual({
      a: 1,
    })
  })

  test('throws the exception of a route, and the answer is the same', async () => {
    @Controller('orders')
    class Orders {
      @Post('route', { body: Order })
      route() {}

      @Post('service', { body: z.unknown() })
      service({ body }: { body: unknown }) {
        checkValue(Order, body)
      }
    }
    const app = await createApp({ logger: false, controllers: [Orders] })
    const send = async (path: string) => {
      const response = await app.request(`/orders/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address: { postcode: '1' }, lines: [{ quantity: 'x' }] }),
      })
      return { status: response.status, body: await response.json() }
    }
    const answer = await send('service')
    expect(answer).toEqual(await send('route'))
    expect(answer).toMatchObject({
      status: 400,
      body: { errors: [{ in: 'body', path: 'address.postcode' }, { path: 'lines.0.quantity' }] },
    })
  })

  test('a status, a prefix for the paths, and the part of the request', () => {
    const value = { address: { postcode: '1' }, lines: [] }
    const error = thrownBy(Order, value, { status: 422, path: 'input', in: 'query' })
    expect(error).toBeInstanceOf(ValidationException)
    expect(error).toBeInstanceOf(BadRequestException)
    expect(error.name).toBe('ValidationException')
    expect(error.issues).toMatchObject([{ in: 'query', path: 'input.address.postcode' }])
    expect(error.getResponse()).toMatchObject({
      title: 'Unprocessable Entity',
      status: 422,
      detail: 'Request validation failed',
      errors: error.issues,
    })
    expect(thrownBy(z.string(), 1, { path: 'alt' }).issues).toMatchObject([{ path: 'alt' }])
    expect(thrownBy(z.string(), 1).issues).toMatchObject([{ in: 'body', path: '' }])
    expect(thrownBy(z.string(), 1).status).toBe(400)
  })

  test('an asynchronous schema is an error of the program, and leaves no rejection behind', async () => {
    const unhandled: unknown[] = []
    const note = (reason: unknown) => void unhandled.push(reason)
    process.on('unhandledRejection', note)
    const rejects: StandardSchemaV1 = {
      '~standard': { version: 1, vendor: 'own', validate: () => Promise.reject(new Error('down')) },
    }
    for (const schema of [Slow, rejects]) {
      const error = thrownBy(schema, 'free')
      expect(error).not.toBeInstanceOf(ValidationException)
      expect(error.message).toContain('checkValueAsync')
    }
    await new Promise((done) => setTimeout(done, 10))
    process.off('unhandledRejection', note)
    expect(unhandled).toEqual([])
  })
})

test('checkValueAsync() takes both kinds of schema', async () => {
  const text = await checkValueAsync(Slow, 'free')
  expectTypeOf(text).toEqualTypeOf<string>()
  expect(text).toBe('free')
  expect(await checkValueAsync(z.number(), 1)).toBe(1)
  await expect(checkValueAsync(Slow, 'taken', { status: 422, path: 'name' })).rejects.toMatchObject({
    status: 422,
    issues: [{ in: 'body', path: 'name', message: 'Taken' }],
  })
})

test('in a resolver, the client gets the issues in `extensions.errors`', async () => {
  @Injectable()
  class Resolvers {
    ok = () => true
    order({ input }: { input: unknown }) {
      return checkValue(Order, input, { status: 422, path: 'input' }).address.postcode
    }
  }
  const schema = buildSchema(`
    input Address { postcode: String! }
    input Line { quantity: Int }
    input Order { address: Address!, lines: [Line!]! }
    type Query { ok: Boolean }
    type Mutation { order(input: Order!): String }
  `)
  const app = await createApp({ logger: false, plugins: [graphql({ schema, resolvers: [Resolvers] })] })
  const send = async (postcode: string) => {
    const response = await app.request('/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: 'mutation ($input: Order!) { order(input: $input) }',
        variables: { input: { address: { postcode }, lines: [] } },
      }),
    })
    return response.json()
  }
  expect(await send('1000')).toEqual({ data: { order: '1000' } })
  const message = 'Too small: expected string to have >=4 characters'
  expect(await send('1')).toMatchObject({
    data: { order: null },
    errors: [
      {
        message: 'Request validation failed',
        path: ['order'],
        extensions: {
          errors: [{ in: 'body', path: 'input.address.postcode', message }],
          code: 'UNPROCESSABLE',
          status: 422,
        },
      },
    ],
  })
})
