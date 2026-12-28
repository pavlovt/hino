import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Context } from 'hono'
import { csrf } from 'hono/csrf'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  All,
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
import { Socket, sockets } from '../../src/ws/index.js'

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

  describe('who may call the endpoint', () => {
    const list = (headers: Record<string, string> = {}, extra = {}) =>
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', ...extra }),
      })
    const statuses = async (
      options: Partial<Parameters<typeof mcp>[0]>,
      headers: Record<string, string>[],
    ) => {
      const app = await makeApp({}, options)
      return Promise.all(headers.map(async (one) => (await app.fetch(list(one))).status))
    }
    const page = { origin: 'https://evil.example', host: 'localhost' }

    test('no page by default or with an empty list, and whoever is no browser', async () => {
      expect(await statuses({}, [page, { origin: 'null' }, {}])).toEqual([403, 403, 200])
      expect(await statuses({ allowedOrigins: [] }, [page, {}])).toEqual([403, 200])
      expect(await statuses({ allowedOrigins: () => true }, [page])).toEqual([200])
    })

    test('a host is the same in any case', async () => {
      expect(
        await statuses({ allowedHosts: ['A.example:3000'] }, [
          { host: 'a.example:3000' },
          { host: 'A.EXAMPLE:3000' },
        ]),
      ).toEqual([200, 200])
    })

    test('no host with an empty list', async () => {
      expect(await statuses({ allowedHosts: [] }, [{ host: 'a.example' }, {}])).toEqual([403, 403])
      expect(await statuses({ allowedHosts: ['a.example'] }, [{ host: 'a.example' }, { host: 'b' }])).toEqual(
        [200, 403],
      )
    })

    test('the limit holds for what middleware unpacks', async () => {
      const unpack = async (c: Context, next: () => Promise<void>) => {
        const body = c.req.raw.body!.pipeThrough(new DecompressionStream('gzip'))
        c.req.raw = new Request(c.req.raw, { body, duplex: 'half' } as RequestInit)
        await next()
      }
      const app = await makeApp({}, { middleware: [unpack], bodyLimit: 10_000 })
      const packed = async (size: number) => {
        const request = list({}, { params: { text: 'x'.repeat(size) } })
        const body = await new Response(
          request.body!.pipeThrough(new CompressionStream('gzip')),
        ).arrayBuffer()
        const headers = { ...Object.fromEntries(request.headers), 'content-length': String(body.byteLength) }
        return (await app.fetch(new Request(request.url, { method: 'POST', headers, body }))).status
      }
      expect(await packed(100)).toBe(200)
      expect(await packed(1_000_000)).toBe(413)
    })

    test('the limit is the one of the option, and holds before the middleware', async () => {
      let ran = 0
      let read = 0
      const middleware = [
        async (c: Context, next: () => Promise<void>) => {
          ran++
          read = (await c.req.text()).length
          await next()
        },
      ]
      const large = { params: { text: 'x'.repeat(5 * 1024 * 1024) } }
      const small = await makeApp({}, { middleware })
      const length = String(5 * 1024 * 1024 + 100)
      expect((await small.fetch(list({ 'content-length': length }, large))).status).toBe(413)
      expect(ran).toBe(0)
      // Without a length it is counted while it is read, so the middleware runs and gets no more of it.
      expect((await small.fetch(list({}, large))).status).toBe(413)
      expect([ran, read]).toEqual([1, 0])
      for (const bodyLimit of [false, 6 * 1024 * 1024] as const) {
        const app = await makeApp({}, { middleware, bodyLimit })
        expect((await app.fetch(list({}, large))).status).toBe(200)
      }
    })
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

test('a limit that is not a number stops the boot instead of being no limit', () => {
  const plugin = (bodyLimit: number) => mcp({ name: 'x', version: '1', bodyLimit })
  expect(() => plugin(Number.NaN)).toThrow('mcp({ bodyLimit })')
  expect(() => plugin(-1)).toThrow('mcp({ bodyLimit })')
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

  test('a call without a body passes csrf(), and a form of another site does not', async () => {
    const seen: (string | undefined)[] = []

    @Controller('jobs')
    class JobController {
      @Tool({ name: 'close_job', description: 'Closes a job' })
      @Post(':id/close', { params: z.object({ id: z.coerce.number() }) })
      closeJob({ params }: { params: { id: number } }, c: Context) {
        seen.push(c.req.header('content-type'))
        return { closed: params.id }
      }

      @Tool({ name: 'remove_job', description: 'Removes a job' })
      @Delete(':id')
      removeJob() {}
    }
    const app = await createApp({
      controllers: [JobController],
      plugins: [mcp({ name: 'jobs', version: '1.0.0' })],
      middleware: [csrf()],
      logger: false,
    })
    const named = (name: string) => tools(app).find((tool) => tool.name === name)!
    expect(await named('close_job').execute({ id: 1 })).toEqual({
      status: 201,
      isError: false,
      data: { closed: 1 },
    })
    expect(seen).toEqual(['application/json'])
    expect(await named('remove_job').execute({ id: 1 })).toMatchObject({ isError: false })

    const client = await connect(app)
    expect(await client.callTool({ name: 'close_job', arguments: { id: 2 } })).toMatchObject({
      content: [{ type: 'text', text: '{"closed":2}' }],
    })
    await client.close()

    // What a page of another site can send without asking first: these types, or none.
    for (const type of [
      undefined,
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data',
    ]) {
      const headers = { origin: 'https://other.example', ...(type && { 'content-type': type }) }
      for (const path of ['/jobs/1/close', '/mcp']) {
        const response = await app.request(path, { method: 'POST', headers })
        expect([type, path, response.status]).toEqual([type, path, 403])
      }
    }
    expect(seen).toHaveLength(2)
    await app.close()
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
    class Live {
      @Socket()
      @Tool({ description: 'A socket.' })
      open() {}
    }
    await expect(
      createApp({
        controllers: [Live],
        plugins: [sockets(), mcp({ name: 't', version: '1' })],
        logger: false,
      }),
    ).rejects.toThrow('this route is a WebSocket (@Socket())')

    @Controller('f')
    class BadName {
      @Get()
      @Tool({ name: 'has spaces', description: 'Bad.' })
      bad() {}
    }
    await expect(boot(BadName)).rejects.toThrow('the name "has spaces" may have letters, digits')
  })

  test('a tool needs one method and one path', async () => {
    @Controller('any')
    class AnyMethod {
      @All('thing')
      @Tool({ description: 'Any method.' })
      thing() {}
    }
    const any = await createApp({ controllers: [AnyMethod], logger: false })
    expect(() => tools(any)).toThrow(
      'hino: @Tool() on AnyMethod.thing: a tool needs one method and a path without `*`.',
    )

    @Controller('files')
    class Wildcard {
      @Get('*')
      @Tool({ description: 'Any file.' })
      file() {}
    }
    const wildcard = await createApp({ controllers: [Wildcard], logger: false })
    expect(() => tools(wildcard)).toThrow('a tool needs one method and a path without `*`.')
  })

  describe('a schema whose library does not make JSON Schema', () => {
    /** A Standard Schema written by hand: it validates, and says nothing of its shape. */
    const handWritten = <T>(): StandardSchemaV1<unknown, T> => ({
      '~standard': { version: 1, vendor: 'test', validate: (value) => ({ value: value as T }) },
    })
    const filter = { query: handWritten<{ label: string }>() }

    @Controller('notes')
    class NoteController {
      @Get('', filter)
      @Tool({ description: 'Lists notes.' })
      list({ query }: Input<typeof filter>) {
        return { label: query.label }
      }
    }
    const boot = () => createApp({ controllers: [NoteController], logger: false })

    test('is refused, and the error says what to do', async () => {
      const app = await boot()
      expect(() => tools(app)).toThrow(
        'hino: @Tool() on NoteController.list (query) cannot be turned into JSON Schema. ' +
          'Use a schema library that makes JSON Schema, as Zod 4 does, or pass `toJsonSchema`.',
      )
    })

    test('`toJsonSchema` makes it, and is told the schema and the direction', async () => {
      const app = await boot()
      const asked: Array<[unknown, string]> = []
      const [tool] = tools(app, {
        toJsonSchema: (schema, direction) => {
          asked.push([schema, direction])
          return {
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            type: 'object',
            properties: { label: { type: 'string' } },
            required: ['label'],
          }
        },
      })
      expect(asked).toEqual([[filter.query, 'input']])
      // The dialect is the document's to name, not each schema's.
      expect(tool!.inputSchema).toEqual({
        type: 'object',
        properties: { label: { type: 'string' } },
        required: ['label'],
      })
      expect(await tool!.execute({ label: 'urgent' })).toMatchObject({
        status: 200,
        data: { label: 'urgent' },
      })
    })

    test('a schema that its library cannot convert is refused with the reason', async () => {
      const when = { body: z.object({ at: z.date() }) }
      @Controller('events')
      class EventController {
        @Post('', when)
        @Tool({ description: 'Adds an event.' })
        add(_input: Input<typeof when>) {}
      }
      const app = await createApp({ controllers: [EventController], logger: false })
      expect(() => tools(app)).toThrow(
        /^hino: @Tool\(\) on EventController\.add \(body\) cannot be turned into JSON Schema: .+\. Change that part of the schema, or pass `toJsonSchema`\.$/,
      )
      // `toJsonSchema` is asked for what the library could not do.
      const [tool] = tools(app, {
        toJsonSchema: () => ({ type: 'object', properties: { at: { type: 'string', format: 'date-time' } } }),
      })
      expect(tool!.inputSchema.properties).toEqual({ at: { type: 'string', format: 'date-time' } })
    })

    test('the definitions that are under `definitions` stay with the tool', async () => {
      const schema = { body: handWritten<object>() }
      @Controller('labels')
      class LabelController {
        @Post('', schema)
        @Tool({ description: 'Adds a label.' })
        add(_input: Input<typeof schema>) {}
      }
      const app = await createApp({ controllers: [LabelController], logger: false })
      const [tool] = tools(app, {
        toJsonSchema: () => ({
          type: 'object',
          properties: { color: { $ref: '#/definitions/Color' } },
          definitions: { Color: { type: 'string' } },
        }),
      })
      expect(tool!.inputSchema.definitions).toEqual({ Color: { type: 'string' } })
    })

    test('two schemas of one tool may share a definition, and may not define it differently', async () => {
      const both = { query: handWritten<object>(), body: handWritten<object>() }
      @Controller('labels')
      class LabelController {
        @Post('', both)
        @Tool({ description: 'Adds a label.' })
        add(_input: Input<typeof both>) {}
      }
      const app = await createApp({ controllers: [LabelController], logger: false })
      const part = (schema: unknown) => (schema === both.query ? 'query' : 'body')
      const withColor = (color: object) => (schema: unknown) => ({
        type: 'object',
        properties: { [`${part(schema)}Color`]: { $ref: '#/$defs/Color' } },
        $defs: { Color: part(schema) === 'query' ? { type: 'string' } : color },
      })

      const [tool] = tools(app, { toJsonSchema: withColor({ type: 'string' }) })
      expect(Object.keys(tool!.inputSchema.properties as object)).toEqual(['queryColor', 'bodyColor'])
      expect(tool!.inputSchema.$defs).toEqual({ Color: { type: 'string' } })

      expect(() => tools(app, { toJsonSchema: withColor({ type: 'number' }) })).toThrow(
        'hino: @Tool() on LabelController.add: two schemas define "Color" differently.',
      )

      // Under `definitions` they stop no boot, as before those were read: the tool is without them.
      const [split] = tools(app, {
        toJsonSchema: (schema: unknown) => ({
          type: 'object',
          properties: { [`${part(schema)}Color`]: { $ref: '#/definitions/Color' } },
          definitions: { Color: { type: part(schema) === 'query' ? 'string' : 'number' } },
        }),
      })
      expect(Object.keys(split!.inputSchema)).toEqual(['type', 'properties'])
    })
  })

  test('what a route answers is the data: JSON when it says so, and text otherwise', async () => {
    @Controller('raw')
    class RawController {
      @Get('text')
      @Tool({ description: 'Plain text.' })
      text(_input: Input, c: Context) {
        return c.text('just text')
      }

      // It says JSON and is not: the text is still worth more to the caller than an error.
      @Get('broken')
      @Tool({ description: 'Not the JSON it says it is.' })
      broken() {
        return new Response('{"cut": ', { headers: { 'content-type': 'application/json' } })
      }
    }
    const app = await createApp({ controllers: [RawController], logger: false })
    const named = (name: string) => tools(app).find((tool) => tool.name === name)!
    expect(await named('raw_text').execute()).toEqual({ status: 200, isError: false, data: 'just text' })
    expect(await named('raw_broken').execute()).toEqual({ status: 200, isError: false, data: '{"cut": ' })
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
        plugins: [mcp({ name: 't', version: '1', public: true })],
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
      plugins: [mcp({ name: 't', version: '1', public: true })],
      requireGuards: true,
      logger: false,
    })
    expect(await tools(app)[0]!.execute()).toMatchObject({ status: 200, data: { ok: true } })
  })
})
