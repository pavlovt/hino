import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  type App,
  type CanActivate,
  Controller,
  createApp,
  type ExecutionContext,
  Get,
  type Input,
  NotFoundException,
  Post,
  UseGuards,
} from '../../src/index.js'
import { mcp, Prompt, Resource, tools } from '../../src/mcp/index.js'

class Staff implements CanActivate {
  canActivate({ c }: ExecutionContext) {
    return c.req.header('authorization') === 'Bearer staff'
  }
}

const byId = { params: z.object({ id: z.string().describe('The number') }) }
const ask = {
  body: z.object({ topic: z.string().describe('About what'), count: z.coerce.number().int().optional() }),
}
const seen: string[] = []

@Controller('docs')
class DocsController {
  @Get('')
  @Resource({ uri: 'shop://docs', description: 'All documents' })
  all() {
    return [{ id: 1 }]
  }

  @Get('text/:id', byId)
  @Resource({ uri: 'shop://docs/{id}', description: 'One document', mimeType: 'text/markdown' })
  one({ params }: Input<typeof byId>) {
    seen.push(params.id)
    if (params.id === 'none') throw new NotFoundException('There is no such document')
    return `# ${params.id}`
  }

  @Get('secret')
  @UseGuards(Staff)
  @Resource({ uri: 'shop://secret', description: 'For staff' })
  secret() {
    return { key: 1 }
  }

  @Get('image')
  @Resource({ uri: 'shop://image', description: 'Not a text' })
  image() {
    return new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png' } })
  }

  @Post('ask', ask)
  @Prompt({ description: 'Asks about a topic', title: 'Ask' })
  ask({ body }: Input<typeof ask>) {
    return `Tell me about ${body.topic}, ${body.count ?? 1} times`
  }

  @Get('talk')
  @Prompt({ name: 'talk', description: 'Two messages' })
  talk() {
    return [
      { role: 'user', text: 'Hi' },
      { role: 'assistant', text: 'Hello' },
    ]
  }

  @Get('broken')
  @Prompt({ name: 'broken', description: 'Not messages' })
  broken() {
    return { role: 'system', text: 'x' }
  }
}

async function connect(app: App, headers: Record<string, string> = {}) {
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      fetch: async (input, init) => app.fetch(new Request(input as string | URL, init)),
      requestInit: { headers },
    }),
  )
  return client
}

const make = () =>
  createApp({ controllers: [DocsController], plugins: [mcp({ name: 'shop', version: '1' })] })

describe('a template with text behind a variable', () => {
  const byName = { params: z.object({ name: z.string() }) }
  const byBoth = { params: z.object({ owner: z.string(), name: z.string() }) }

  @Controller('files')
  class Files {
    @Get(':name', byName)
    @Resource({ uri: 'shop://file/{name}.json', description: 'A file' })
    file({ params }: Input<typeof byName>) {
      return { file: params.name }
    }

    @Get('old/:name', byName)
    @Resource({ uri: 'shop://file/{name}.min.json', description: 'A small file' })
    small({ params }: Input<typeof byName>) {
      return { small: params.name }
    }

    @Get(':owner/:name', byBoth)
    @Resource({ uri: 'shop://repo/{owner}-v-{name}', description: 'A repository' })
    repository({ params }: Input<typeof byBoth>) {
      return params
    }
  }

  test('reads a value that has a character of that text', async () => {
    const app = await createApp({
      controllers: [Files],
      plugins: [mcp({ name: 'shop', version: '1' })],
      logger: false,
    })
    const client = await connect(app)
    const read = async (uri: string) =>
      JSON.parse(((await client.readResource({ uri })).contents[0] as { text: string }).text)
    expect(await read('shop://file/v1.2.json')).toEqual({ file: 'v1.2' })
    expect(await read('shop://repo/my-team-v-my-app')).toEqual({ owner: 'my-team', name: 'my-app' })
    // What was read before is read as before: the first template that matched so stays in front.
    expect(await read('shop://file/a.min.json')).toEqual({ small: 'a' })
    expect(await read('shop://file/a.json')).toEqual({ file: 'a' })
    await app.close()
  })
})

describe('mcp() resources', () => {
  test('lists and reads fixed and templated resources', async () => {
    const client = await connect(await make())
    expect(client.getServerCapabilities()).toEqual({ tools: {}, resources: {}, prompts: {} })
    expect((await client.listResources()).resources.map((r) => r.uri)).toEqual([
      'shop://docs',
      'shop://secret',
      'shop://image',
    ])
    expect((await client.listResourceTemplates()).resourceTemplates).toEqual([
      {
        uriTemplate: 'shop://docs/{id}',
        name: 'docs_one',
        description: 'One document',
        mimeType: 'text/markdown',
      },
    ])
    expect((await client.readResource({ uri: 'shop://docs' })).contents).toEqual([
      { uri: 'shop://docs', mimeType: 'application/json', text: '[{"id":1}]' },
    ])
    expect((await client.readResource({ uri: 'shop://docs/a%20b' })).contents).toEqual([
      { uri: 'shop://docs/a%20b', mimeType: 'text/markdown', text: '# a b' },
    ])
    // Encoded twice stays encoded once: it is not decoded again on the way.
    expect((await client.readResource({ uri: 'shop://docs/%252e%252e' })).contents[0]).toMatchObject({
      text: '# %2e%2e',
    })
  })

  test('refuses a value that is a path, and what is not there', async () => {
    seen.length = 0
    const client = await connect(await make())
    for (const value of ['..', '.', '%2e%2e', '..%2Fsecret', '..%5Cx', 'a%00', '%E0%A4%A', '']) {
      await expect(client.readResource({ uri: `shop://docs/${value}` })).rejects.toMatchObject({
        code: -32602,
      })
    }
    for (const uri of [
      'shop://docs/a/b',
      'shop://docs/../secret',
      'shop://docs/1?x=1',
      'shop://nope',
      'file:///etc/passwd',
    ]) {
      await expect(client.readResource({ uri })).rejects.toMatchObject({ code: -32002 })
    }
    expect(seen).toEqual([])
    await expect(client.readResource({ uri: `shop://docs/${'a'.repeat(3000)}` })).rejects.toMatchObject({
      code: -32602,
    })
    await expect(client.readResource({ uri: 'shop://docs/none' })).rejects.toMatchObject({
      code: -32002,
      data: { status: 404 },
    })
    await expect(client.readResource({ uri: 'shop://image' })).rejects.toMatchObject({ code: -32603 })
  })

  test("the route's guards apply to the caller", async () => {
    const app = await make()
    const anonymous = await connect(app)
    await expect(anonymous.readResource({ uri: 'shop://secret' })).rejects.toMatchObject({
      code: -32600,
      data: { status: 403 },
    })
    const staff = await connect(app, { authorization: 'Bearer staff' })
    expect((await staff.readResource({ uri: 'shop://secret' })).contents[0]).toMatchObject({
      text: '{"key":1}',
    })
  })

  test('a resource or a prompt is not a tool', async () => {
    expect(tools(await make())).toEqual([])
  })
})

describe('mcp() prompts', () => {
  test('lists prompts with their arguments, and gets their messages', async () => {
    const client = await connect(await make())
    const { prompts } = await client.listPrompts()
    expect(prompts[0]).toEqual({
      name: 'docs_ask',
      title: 'Ask',
      description: 'Asks about a topic',
      arguments: [
        { name: 'topic', description: 'About what', required: true },
        { name: 'count', required: false },
      ],
    })
    expect(await client.getPrompt({ name: 'docs_ask', arguments: { topic: 'tea', count: '2' } })).toEqual({
      description: 'Asks about a topic',
      messages: [{ role: 'user', content: { type: 'text', text: 'Tell me about tea, 2 times' } }],
    })
    expect((await client.getPrompt({ name: 'talk' })).messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
    ])
  })

  test('refuses wrong arguments, an unknown prompt and a route that returns no messages', async () => {
    const client = await connect(await make())
    await expect(client.getPrompt({ name: 'docs_ask', arguments: {} })).rejects.toMatchObject({
      code: -32602,
    })
    await expect(
      client.getPrompt({ name: 'docs_ask', arguments: { topic: 'x', count: 'many' } }),
    ).rejects.toMatchObject({ code: -32602 })
    await expect(client.getPrompt({ name: '__proto__' })).rejects.toMatchObject({ code: -32602 })
    await expect(client.getPrompt({ name: 'broken' })).rejects.toMatchObject({ code: -32603 })
    await expect(client.getPrompt({ name: 'broken' })).rejects.toThrow('returns a text')
  })
})

describe('boot mistakes', () => {
  const boot = (controller: new () => unknown) =>
    createApp({ controllers: [controller as never], plugins: [mcp({ name: 'a', version: '1' })] })
  const route = (method: typeof Get, uri: string, schema: object = {}) => {
    @Controller('x')
    class X {
      @method(':id', schema)
      @Resource({ uri, description: 'd' })
      one() {
        return 1
      }
    }
    return X
  }

  test.each([
    [Post, 'x://{id}', 'its route is a GET'],
    [Get, 'no-scheme/{id}', 'is not a URI'],
    [Get, 'x://fixed', 'must have {id}'],
    [Get, 'x://{id}/{other}', '{other} is not a path parameter'],
    [Get, 'x://{id}{id}', 'is not a template'],
    [Get, 'x://{+id}', 'is not a template'],
    [Get, 'x://{id}-{id}', 'twice'],
  ])('%#: %s %s', async (method, uri, message) => {
    await expect(boot(route(method, uri))).rejects.toThrow(message)
  })

  test('two resources with one URI, two prompts with one name, an argument that is an object', async () => {
    @Controller('x')
    class Twice {
      @Get('a')
      @Resource({ uri: 'x://a', description: 'd' })
      a() {
        return 1
      }
      @Get('b')
      @Resource({ uri: 'x://a', description: 'd' })
      b() {
        return 1
      }
    }
    await expect(boot(Twice)).rejects.toThrow('two resources have the URI "x://a"')

    @Controller('x')
    class Names {
      @Get('a')
      @Prompt({ name: 'p', description: 'd' })
      a() {
        return ''
      }
      @Get('b')
      @Prompt({ name: 'p', description: 'd' })
      b() {
        return ''
      }
    }
    await expect(boot(Names)).rejects.toThrow('two prompts are named "p"')

    const body = { body: z.object({ filter: z.object({ a: z.string() }) }) }
    @Controller('x')
    class Nested {
      @Post('', body)
      @Prompt({ description: 'd' })
      a() {
        return ''
      }
    }
    await expect(boot(Nested)).rejects.toThrow('"filter" is not one')
  })

  test('a value of a query field is refused as a path too', async () => {
    const query = { query: z.object({ name: z.string() }) }
    @Controller('x')
    class Files {
      @Get('', query)
      @Resource({ uri: 'x://files/{name}', description: 'd' })
      one({ query: { name } }: Input<typeof query>) {
        return name
      }
    }
    const client = await connect(await boot(Files))
    expect((await client.readResource({ uri: 'x://files/a' })).contents[0]).toMatchObject({ text: 'a' })
    for (const uri of ['x://files/..', 'x://files/%2E']) {
      await expect(client.readResource({ uri })).rejects.toMatchObject({ code: -32602 })
    }
  })

  test.each([..."!$&'()*+,;=:@-._~|^[]", '/', '?', '#', 'é', '😀'])(
    'a template with "%s" between its values',
    async (separator) => {
      const two = { params: z.object({ a: z.string(), b: z.string() }) }
      @Controller('x')
      class Pair {
        @Get(':a/:b', two)
        @Resource({ uri: `x://{a}${separator}{b}`, description: 'd' })
        one({ params }: Input<typeof two>) {
          return `${params.a}|${params.b}`
        }
      }
      const client = await connect(await boot(Pair))
      const read = await client.readResource({ uri: `x://1${separator}2` })
      expect(read.contents[0]).toMatchObject({ text: '1|2' })
    },
  )

  test('a query written into the URI', async () => {
    const query = { query: z.object({ q: z.string(), page: z.coerce.number() }) }
    @Controller('x')
    class Search {
      @Get('', query)
      @Resource({ uri: 's://search?q={q}&page={page}', description: 'd' })
      one({ query: { q, page } }: Input<typeof query>) {
        return { q, page }
      }
    }
    const client = await connect(await boot(Search))
    expect((await client.readResource({ uri: 's://search?q=a%26b&page=2' })).contents[0]).toMatchObject({
      text: '{"q":"a&b","page":2}',
    })
  })

  const answering = async (answer: () => Response) => {
    @Controller('x')
    class Answer {
      @Get('r')
      @Resource({ uri: 'x://r', description: 'd' })
      resource() {
        return answer()
      }
      @Get('p')
      @Prompt({ name: 'p', description: 'd' })
      prompt() {
        return answer()
      }
    }
    return connect(await boot(Answer))
  }
  const typed =
    (type: string, body = '<a/>') =>
    () =>
      new Response(body, { headers: { 'content-type': type } })

  test.each([
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
    'application/x-xmlish',
    'application/jsonl-binary',
    'application/octet-stream',
  ])('"%s" is not a text', async (type) => {
    const client = await answering(typed(type))
    await expect(client.readResource({ uri: 'x://r' })).rejects.toMatchObject({ code: -32603 })
  })

  test.each([
    'text/csv; charset=utf-8',
    'application/json',
    'Application/XML',
    'application/ld+json',
    'image/svg+xml',
  ])('"%s" is a text', async (type) => {
    const client = await answering(typed(type))
    expect((await client.readResource({ uri: 'x://r' })).contents[0]).toMatchObject({ text: '<a/>' })
  })

  test.each([302, 304, 307])('a %i is a failure of a resource and of a prompt', async (status) => {
    const client = await answering(() => new Response(null, { status, headers: { location: '/login' } }))
    const refused = { code: -32600, message: expect.stringContaining(String(status)) }
    await expect(client.readResource({ uri: 'x://r' })).rejects.toMatchObject(refused)
    await expect(client.getPrompt({ name: 'p' })).rejects.toMatchObject(refused)
  })

  test("a resource is the response's own text", async () => {
    // Parsed and written again, the number and the spaces would change.
    const body = '{ "n": 12345678901234567890, "f": 1.50 }'
    const client = await answering(typed('application/json', body))
    expect((await client.readResource({ uri: 'x://r' })).contents[0]).toMatchObject({ text: body })
  })

  test('a template with text between its values matches them', async () => {
    const two = { params: z.object({ a: z.string(), b: z.string() }) }
    @Controller('x')
    class Pair {
      @Get(':a/:b', two)
      @Resource({ uri: 'x://{a}-v{b}', description: 'd' })
      one({ params }: Input<typeof two>) {
        return `${params.a}|${params.b}`
      }
    }
    const client = await connect(await boot(Pair))
    expect((await client.readResource({ uri: 'x://1-v2' })).contents[0]).toMatchObject({ text: '1|2' })
  })
})
