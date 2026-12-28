import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { Controller, createApp, Get, type Input, Post } from '../../src/index.js'
import { Tool, tools } from '../../src/mcp/index.js'
import { offerResourcesAndPrompts, Resource } from '../../src/mcp/resources.js'

const byName = { params: z.object({ name: z.string() }) }

@Controller('things')
class Things {
  @Get('one/:name', byName)
  @Tool({ name: 'one', description: 'One' })
  one({ params }: Input<typeof byName>) {
    return params
  }

  @Get('odd/:constructor')
  @Tool({ name: 'odd', description: 'A parameter with the name of what every object has' })
  odd() {
    return 'reached'
  }

  @Post('make', { body: z.strictObject({ a: z.string() }) })
  @Tool({ name: 'make', description: 'Make' })
  make({ body }: { body: object }) {
    return body
  }
}

const toolOf = async (name: string) => {
  const app = await createApp({ controllers: [Things], logger: false })
  return tools(app).find((tool) => tool.name === name)!
}

describe('the arguments of a tool', () => {
  test('a text that no URL can hold is refused, and not an error of the caller', async () => {
    const tool = await toolOf('one')
    expect(await tool.execute({ name: '\ud800' })).toMatchObject({
      status: 400,
      isError: true,
      data: { detail: expect.stringContaining('"name"') },
    })
    expect(await tool.execute({ name: '\ud83d\ude00' })).toMatchObject({ status: 200 })
  })

  test('a parameter that was not given is not taken from Object.prototype', async () => {
    const tool = await toolOf('odd')
    expect(await tool.execute({})).toMatchObject({ status: 400 })
    expect(await tool.execute({ constructor: 'x' })).toMatchObject({ status: 200, data: 'reached' })
  })

  test('an unknown argument with an odd name reaches the schema, which refuses it', async () => {
    const tool = await toolOf('make')
    expect(await tool.execute({ a: 'x' })).toMatchObject({ isError: false })
    expect(await tool.execute(JSON.parse('{"a":"x","__proto__":{"b":1}}'))).toMatchObject({ status: 400 })
  })
})

test('a GET with a body is a mistake that the boot tells', async () => {
  @Controller('search')
  class Search {
    @Get('', { body: z.object({ q: z.string() }) })
    @Tool({ name: 'search', description: 'Search' })
    find() {
      return []
    }
  }
  const app = await createApp({ controllers: [Search], logger: false })
  expect(() => tools(app)).toThrow(/a GET request has no body/)
})

test('a problem without a title or a detail is not the word undefined', async () => {
  @Controller('odd')
  class OddController {
    @Get()
    @Resource({ uri: 'x://odd', description: 'Fails' })
    get() {
      throw new Error('mapped below')
    }
  }
  const app = await createApp({
    controllers: [OddController],
    logger: false,
    mapError: () => Response.json({ code: 'E1' }, { status: 409 }),
  })
  const handlers: Array<(request: object, extra: object) => Promise<unknown>> = []
  const server = { setRequestHandler: (_schema: unknown, handler: never) => void handlers.push(handler) }
  offerResourcesAndPrompts(app, {}).register(server as never, () => ({}))
  await expect(handlers[2]!({ params: { uri: 'x://odd' } }, {})).rejects.toThrow(/The route answered 409$/)
})

test('an optional argument behind one that is left out is refused, and not taken for the first', async () => {
  @Controller('items')
  class Items {
    @Get('two/:a?/:b?')
    @Tool({ name: 'two', description: 'Two' })
    two({ params }: Input) {
      return params
    }

    @Get('text/:a?/x/:b?')
    @Tool({ name: 'text', description: 'A text between the two' })
    text({ params }: Input) {
      return params
    }
  }
  const app = await createApp({ controllers: [Items], logger: false })
  const [two, text] = tools(app)
  expect(await two!.execute({ b: '42' })).toMatchObject({
    status: 400,
    isError: true,
    data: { detail: 'The argument "b" needs "a", which is in front of it in the path' },
  })
  expect(await two!.execute({ a: '', b: '42' })).toMatchObject({ status: 400 })
  expect(await two!.execute({})).toMatchObject({ status: 200, data: {} })
  expect(await two!.execute({ a: '1' })).toMatchObject({ status: 200, data: { a: '1' } })
  expect(await two!.execute({ a: '1', b: '42' })).toMatchObject({ status: 200, data: { a: '1', b: '42' } })
  expect(await text!.execute({})).toMatchObject({ status: 200, data: {} })
  expect((await text!.execute({ a: '1' })).data).toEqual({ a: '1' })
})
