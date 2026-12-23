import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  type App,
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  Delete,
  type ExecutionContext,
  Get,
  type Input,
  NotFoundException,
  Post,
  Public,
  Put,
  Render,
  Sse,
  UnauthorizedException,
  UseGuards,
  VIEW_RENDERER,
} from '../../src/index.js'
import { mcp, Tool, tools } from '../../src/mcp/index.js'

interface Task {
  id: number
  title: string
  done: boolean
}

const task = z.object({ id: z.number(), title: z.string(), done: z.boolean() })
const byId = { params: z.object({ id: z.coerce.number().int() }), response: task }
const search = {
  query: z.object({
    done: z.enum(['true', 'false']).optional(),
    limit: z.coerce.number().int().max(50).default(10),
  }),
  response: z.array(task),
}
const create = { body: z.object({ title: z.string().min(1).describe('What to do') }), response: task }
const rename = {
  params: z.object({ id: z.coerce.number().int() }),
  body: z.object({ title: z.string().min(1) }),
}

class TokenGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (context.c.req.header('authorization') !== 'Bearer secret') throw new UnauthorizedException()
    return true
  }
}

function makeApp(options: Partial<AppOptions> = {}, mcpOptions: Partial<Parameters<typeof mcp>[0]> = {}) {
  const tasks: Task[] = [
    { id: 1, title: 'Write', done: true },
    { id: 2, title: 'Test', done: false },
  ]

  @Controller('tasks')
  class TaskController {
    @Get('', search)
    @Tool({ description: 'Lists tasks, newest last.' })
    list({ query }: Input<typeof search>) {
      const wanted =
        query.done === undefined ? tasks : tasks.filter((item) => String(item.done) === query.done)
      return wanted.slice(0, query.limit)
    }

    @Get(':id', byId)
    @Tool({ name: 'get_task', title: 'Get a task', description: 'One task by its id.' })
    get({ params }: Input<typeof byId>) {
      const found = tasks.find((item) => item.id === params.id)
      if (!found) throw new NotFoundException(`No task ${params.id}`)
      return found
    }

    @Post('', create)
    @Tool({ description: 'Adds a task.' })
    @UseGuards(TokenGuard)
    create({ body }: Input<typeof create>) {
      const added = { id: tasks.length + 1, title: body.title, done: false }
      tasks.push(added)
      return added
    }

    @Put(':id', rename)
    @Tool({ description: 'Renames a task.' })
    rename({ params, body }: Input<typeof rename>) {
      const found = tasks.find((item) => item.id === params.id)
      if (!found) throw new NotFoundException(`No task ${params.id}`)
      found.title = body.title
    }

    @Delete(':id', { params: byId.params })
    @Tool({ description: 'Deletes a task.' })
    remove({ params }: { params: { id: number } }) {
      tasks.splice(
        tasks.findIndex((item) => item.id === params.id),
        1,
      )
    }

    // Not a tool.
    @Get('export/all')
    exportAll() {
      return tasks
    }
  }

  return createApp({
    controllers: [TaskController],
    plugins: [mcp({ name: 'tasks', version: '1.2.3', ...mcpOptions })],
    logger: false,
    ...options,
  })
}

/** A client of the official SDK, connected to the app without a server. */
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

const textOf = (result: unknown) => (result as { content: Array<{ text: string }> }).content[0]!.text

describe('mcp()', () => {
  test('a client lists the tools, with their schemas and what the method says about them', async () => {
    const app = await makeApp()
    const client = await connect(app)
    expect(client.getServerVersion()).toMatchObject({ name: 'tasks', version: '1.2.3' })

    const { tools: listed } = await client.listTools()
    // The route without @Tool() is not there.
    expect(listed.map((tool) => tool.name).sort()).toEqual([
      'get_task',
      'task_create',
      'task_list',
      'task_remove',
      'task_rename',
    ])
    const named = (name: string) => listed.find((tool) => tool.name === name)!

    expect(named('get_task')).toMatchObject({
      title: 'Get a task',
      description: 'One task by its id.',
      inputSchema: { type: 'object', required: ['id'] },
      outputSchema: { type: 'object', required: ['id', 'title', 'done'] },
      annotations: { readOnlyHint: true },
    })
    expect(named('task_create').inputSchema).toMatchObject({
      type: 'object',
      properties: { title: { type: 'string', description: 'What to do' } },
      required: ['title'],
    })
    // Path parameters and the body are one object of arguments.
    expect(Object.keys(named('task_rename').inputSchema.properties!).sort()).toEqual(['id', 'title'])
    expect(named('task_rename').annotations).toEqual({ readOnlyHint: false, idempotentHint: true })
    expect(named('task_remove').annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    })
    // A list is not an object, so that tool has no output schema.
    expect(named('task_list').outputSchema).toBeUndefined()
    expect(named('task_create').annotations).toEqual({ readOnlyHint: false })
    await client.close()
  })

  test('a tool call is a request to the route: path, query and body from one object', async () => {
    const app = await makeApp()
    const client = await connect(app)

    const one = await client.callTool({ name: 'get_task', arguments: { id: 2 } })
    expect(one.isError).toBeFalsy()
    expect(one.structuredContent).toEqual({ id: 2, title: 'Test', done: false })
    expect(JSON.parse(textOf(one))).toEqual({ id: 2, title: 'Test', done: false })

    const open = await client.callTool({ name: 'task_list', arguments: { done: 'false', limit: 5 } })
    expect(JSON.parse(textOf(open))).toEqual([{ id: 2, title: 'Test', done: false }])

    const renamed = await client.callTool({ name: 'task_rename', arguments: { id: 2, title: 'Test more' } })
    expect([renamed.isError, textOf(renamed)]).toEqual([undefined, ''])
    expect(JSON.parse(textOf(await client.callTool({ name: 'get_task', arguments: { id: 2 } }))).title).toBe(
      'Test more',
    )

    await client.callTool({ name: 'task_remove', arguments: { id: 1 } })
    expect(JSON.parse(textOf(await client.callTool({ name: 'task_list', arguments: {} })))).toHaveLength(1)
    await client.close()
  })

  test('errors come back as a result the model can read: the problem document', async () => {
    const app = await makeApp()
    const client = await connect(app)

    // Invalid input: the route's own validation answers.
    const invalid = await client.callTool({ name: 'task_list', arguments: { limit: 500 } })
    expect(invalid.isError).toBe(true)
    expect(JSON.parse(textOf(invalid))).toMatchObject({
      status: 400,
      errors: [{ in: 'query', path: 'limit' }],
    })

    const missing = await client.callTool({ name: 'get_task', arguments: { id: 99 } })
    expect(missing.isError).toBe(true)
    expect(missing.structuredContent).toBeUndefined()
    expect(JSON.parse(textOf(missing))).toMatchObject({ status: 404, detail: 'No task 99' })

    // A tool that does not exist is a protocol error.
    await expect(client.callTool({ name: 'nope', arguments: {} })).rejects.toThrow(/Unknown tool: nope/)
    await client.close()
  })

  test('a guarded tool sees the caller: refused without the header, run with it', async () => {
    const app = await makeApp()

    const anonymous = await connect(app)
    const refused = await anonymous.callTool({ name: 'task_create', arguments: { title: 'Sneak in' } })
    expect(refused.isError).toBe(true)
    expect(JSON.parse(textOf(refused))).toMatchObject({ status: 401 })
    await anonymous.close()

    const known = await connect(app, { authorization: 'Bearer secret' })
    const created = await known.callTool({ name: 'task_create', arguments: { title: 'Ship' } })
    expect(created.structuredContent).toEqual({ id: 3, title: 'Ship', done: false })
    await known.close()
  })

  test('other headers are forwarded only when asked for', async () => {
    @Controller('who')
    class WhoController {
      @Get()
      @Tool({ description: 'Says what the route saw.' })
      who(_input: Input, c: import('hono').Context) {
        return { key: c.req.header('x-api-key') ?? null, auth: c.req.header('authorization') ?? null }
      }
    }
    const seen = async (forward?: string[]) => {
      const app = await createApp({
        controllers: [WhoController],
        plugins: [mcp({ name: 'who', version: '1', ...(forward ? { forward } : {}) })],
        logger: false,
      })
      const client = await connect(app, { 'x-api-key': 'k1', authorization: 'Bearer t' })
      const result = await client.callTool({ name: 'who_who', arguments: {} })
      await client.close()
      return JSON.parse(textOf(result))
    }
    expect(await seen()).toEqual({ key: null, auth: 'Bearer t' })
    expect(await seen(['x-api-key'])).toEqual({ key: 'k1', auth: null })
  })

  test('the endpoint is where `path` says, keeps no session, and refuses a foreign origin when told which are allowed', async () => {
    const app = await makeApp({}, { path: '/agents/mcp', allowedOrigins: ['https://app.example'] })
    expect((await app.request('/mcp', { method: 'POST' })).status).toBe(404)

    const call = (origin?: string) =>
      app.request('/agents/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(origin ? { origin } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      })
    const allowed = await call('https://app.example')
    expect(allowed.status).toBe(200)
    expect(allowed.headers.get('mcp-session-id')).toBeNull()
    const answer = (await allowed.json()) as { result: { tools: unknown[] } }
    expect(answer.result.tools).toHaveLength(5)
    expect((await call('https://evil.example')).status).toBe(403)

    const get = await app.request('/agents/mcp', { headers: { accept: 'text/event-stream' } })
    expect([get.status, get.headers.get('allow')]).toEqual([405, 'POST'])
  })

  test('middleware in front of the endpoint', async () => {
    const app = await makeApp(
      {},
      {
        middleware: [
          async (c, next) => {
            if (c.req.header('authorization') !== 'Bearer secret') return c.text('No', 401)
            await next()
          },
        ],
      },
    )
    await expect(connect(app)).rejects.toThrow()
    const client = await connect(app, { authorization: 'Bearer secret' })
    expect((await client.listTools()).tools).toHaveLength(5)
    await client.close()
  })
})

describe('tools()', () => {
  test('the same tools for code in the same process, with an execute that calls the route', async () => {
    const app = await makeApp()
    const list = tools(app)
    const named = (name: string) => list.find((tool) => tool.name === name)!
    expect(list.map((tool) => tool.name)).toHaveLength(5)
    expect(named('get_task').route.path).toBe('/tasks/:id')

    expect(await named('get_task').execute({ id: 1 })).toEqual({
      status: 200,
      isError: false,
      data: { id: 1, title: 'Write', done: true },
    })
    expect(await named('task_create').execute({ title: 'x' })).toMatchObject({ status: 401, isError: true })
    expect(
      await named('task_create').execute({ title: 'Ship' }, { headers: { authorization: 'Bearer secret' } }),
    ).toMatchObject({ status: 201, isError: false, data: { title: 'Ship' } })
    expect(await named('task_rename').execute({ id: 1, title: 'Wrote' })).toEqual({
      status: 204,
      isError: false,
      data: undefined,
    })
  })

  test('a tool of a versioned route calls its version', async () => {
    @Controller({ path: 'things', version: ['1', '2'] })
    class ThingController {
      @Get()
      @Tool({ description: 'Lists things.' })
      list() {
        return ['thing']
      }
    }
    for (const versioning of [
      { type: 'path' } as const,
      { type: 'header', header: 'x-api-version' } as const,
      { type: 'media-type' } as const,
    ]) {
      const app = await createApp({ controllers: [ThingController], versioning, logger: false })
      const [tool, ...rest] = tools(app)
      // Two versions, one tool: the first version listed.
      expect(rest).toEqual([])
      expect(tool!.route.version).toBe('1')
      expect(await tool!.execute()).toMatchObject({ status: 200, data: ['thing'] })
    }
  })

  test('mistakes stop the boot', async () => {
    const boot = (controller: new () => object, options: Partial<AppOptions> = {}) =>
      createApp({
        controllers: [controller],
        plugins: [mcp({ name: 't', version: '1' })],
        logger: false,
        ...options,
      })

    @Controller('a')
    class SameName {
      @Get('one')
      @Tool({ name: 'same', description: 'One.' })
      one() {}

      @Get('two')
      @Tool({ name: 'same', description: 'Two.' })
      two() {}
    }
    await expect(boot(SameName)).rejects.toThrow(
      'hino: two tools are named "same": SameName.one and SameName.two. Give one a `name`.',
    )

    const clash = { params: z.object({ id: z.string() }), body: z.object({ id: z.string() }) }
    @Controller('b')
    class Clash {
      @Post(':id', clash)
      @Tool({ description: 'Clash.' })
      update(_input: Input<typeof clash>) {}
    }
    await expect(boot(Clash)).rejects.toThrow(
      'hino: @Tool() on Clash.update: "id" is in both `params` and `body`. ' +
        'A tool has one object of arguments, so each name can be used once. Rename one.',
    )

    @Controller('c')
    class ListBody {
      @Post('', { body: z.array(z.string()) })
      @Tool({ description: 'A list as the body.' })
      add() {}
    }
    await expect(boot(ListBody)).rejects.toThrow(
      'hino: @Tool() on ListBody.add: the `body` schema must be an object with named fields',
    )

    @Controller('d')
    class Stream {
      @Get()
      @Sse()
      @Tool({ description: 'A stream.' })
      async *events() {}
    }
    await expect(boot(Stream)).rejects.toThrow(
      'hino: @Tool() on Stream.events: a tool answers with JSON, and this route is a stream (@Sse()).',
    )

    @Controller('e')
    class Page {
      @Get()
      @Render('page')
      @Tool({ description: 'A page.' })
      page() {}
    }
    await expect(
      boot(Page, { providers: [{ provide: VIEW_RENDERER, useValue: { render: () => '' } }] }),
    ).rejects.toThrow('this route is a page (@Render())')

    @Controller('f')
    class BadName {
      @Get()
      @Tool({ name: 'has spaces', description: 'Bad.' })
      bad() {}
    }
    await expect(boot(BadName)).rejects.toThrow('the name "has spaces" may have letters, digits')
  })

  test('requireGuards covers tools, because a tool is a route', async () => {
    @Controller('open')
    class Open {
      @Get()
      @Tool({ description: 'Open.' })
      open() {}
    }
    await expect(
      createApp({
        controllers: [Open],
        plugins: [mcp({ name: 't', version: '1' })],
        requireGuards: true,
        logger: false,
      }),
    ).rejects.toThrow('`requireGuards` is on')

    @Controller('open')
    class Marked {
      @Get()
      @Public()
      @Tool({ description: 'Open on purpose.' })
      open() {
        return { ok: true }
      }
    }
    const app = await createApp({
      controllers: [Marked],
      plugins: [mcp({ name: 't', version: '1' })],
      requireGuards: true,
      logger: false,
    })
    expect(await tools(app)[0]!.execute()).toMatchObject({ status: 200, data: { ok: true } })
  })
})
