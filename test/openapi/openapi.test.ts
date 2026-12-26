import { Validator } from '@seriousme/openapi-schema-validator'
import { basicAuth } from 'hono/basic-auth'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  All,
  Controller,
  createApp,
  Delete,
  Get,
  HttpCode,
  type Input,
  type LogFields,
  Logger,
  Post,
  Public,
  Redirect,
  UseGuards,
  Version,
} from '../../src/index.js'
import {
  ApiExcludeController,
  ApiExcludeEndpoint,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
  createOpenApiDocument,
  openapi,
} from '../../src/openapi/index.js'

const User = z.object({ id: z.number().int(), email: z.email() })
const listUsers = {
  query: z.object({
    page: z.coerce.number().int().default(1),
    search: z.string().optional().describe('Part of an email'),
  }),
  response: z.array(User),
}
const getUser = { params: z.object({ id: z.coerce.number().int() }), response: User }
const createUser = {
  body: z.object({ email: z.email() }),
  headers: z.object({ 'idempotency-key': z.string() }),
  response: User,
}

const allow = () => true

@Controller('users')
@UseGuards(allow)
@ApiResponse({ status: 429, description: 'Too many requests' })
class UserController {
  @Get('', listUsers)
  list(_input: Input<typeof listUsers>) {
    return []
  }

  @Get(':id{[0-9]+}', getUser)
  @ApiOperation({ summary: 'One user', operationId: 'getUser' })
  @ApiResponse({ status: 404, description: 'No such user' })
  get({ params }: Input<typeof getUser>) {
    return { id: params.id, email: 'a@b.c' }
  }

  @Post('', createUser)
  create({ body }: Input<typeof createUser>) {
    return { id: 1, email: body.email }
  }

  @Delete(':id')
  @ApiSecurity('apiKey')
  @ApiResponse({ status: 204, description: 'Deleted' })
  remove() {}

  @Public()
  @Get('count')
  @ApiTags('Stats')
  count() {
    return { count: 0 }
  }
}

@Controller()
@ApiTags('Misc')
class MiscController {
  @Get('old')
  @Redirect('/new', 301)
  old() {}

  @Post('imports')
  @HttpCode(202)
  start() {
    return { queued: true }
  }

  @All('files/*')
  files() {}

  @Get('internal')
  @ApiExcludeEndpoint()
  internal() {}
}

@Controller('admin')
@ApiExcludeController()
class HiddenController {
  @Get()
  index() {}
}

const options = {
  info: { title: 'Test API', version: '1.2.3' },
  servers: [{ url: 'https://api.example.com' }],
  tags: [{ name: 'User', description: 'People with accounts' }],
  securitySchemes: {
    bearer: { type: 'http', scheme: 'bearer' },
    apiKey: { type: 'apiKey', in: 'header', name: 'x-api-key' },
  },
  security: [{ bearer: [] }],
}

describe('openapi', () => {
  test('builds a valid OpenAPI 3.1 document from the route table', async () => {
    const app = await createApp({
      controllers: [UserController, MiscController, HiddenController],
      logger: false,
    })
    const document = createOpenApiDocument(app, options)

    const result = await new Validator().validate(structuredClone(document) as any)
    expect(result.errors ?? []).toEqual([])
    expect(result.valid).toBe(true)

    expect(Object.keys(document.paths).sort()).toEqual([
      '/files/{path}',
      '/imports',
      '/old',
      '/users',
      '/users/count',
      '/users/{id}',
    ])
    expect(document.tags).toEqual([
      { name: 'User', description: 'People with accounts' },
      { name: 'Stats' },
      { name: 'Misc' },
    ])

    const list = document.paths['/users']!.get as any
    expect(list.operationId).toBe('UserController_list')
    expect(list.tags).toEqual(['User'])
    expect(list.parameters).toMatchObject([
      { name: 'page', in: 'query', required: false, schema: { type: 'integer', default: 1 } },
      {
        name: 'search',
        in: 'query',
        required: false,
        description: 'Part of an email',
        schema: { type: 'string' },
      },
    ])
    expect(list.responses[200].content['application/json'].schema).toMatchObject({
      type: 'array',
      items: { type: 'object' },
    })
    expect(list.responses[400].content['application/problem+json'].schema.$ref).toBe(
      '#/components/schemas/ValidationProblem',
    )
    expect(list.responses[401]).toBeDefined()
    expect(list.responses[403]).toBeDefined()
    expect(list.responses[429]).toEqual({ description: 'Too many requests' })
    expect(list.security).toEqual([{ bearer: [] }])

    const get = document.paths['/users/{id}']!.get as any
    expect(get).toMatchObject({ operationId: 'getUser', summary: 'One user' })
    expect(get.parameters).toMatchObject([
      { name: 'id', in: 'path', required: true, schema: { type: 'integer' } },
    ])
    expect(get.responses[404]).toEqual({ description: 'No such user' })

    const create = document.paths['/users']!.post as any
    expect(create.requestBody).toMatchObject({
      required: true,
      content: { 'application/json': { schema: { required: ['email'] } } },
    })
    expect(create.parameters).toMatchObject([{ name: 'idempotency-key', in: 'header', required: true }])
    expect(Object.keys(create.responses)).toContain('201')

    const remove = document.paths['/users/{id}']!.delete as any
    expect(remove.parameters).toEqual([
      { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
    ])
    expect(remove.security).toEqual([{ apiKey: [] }])
    expect(Object.keys(remove.responses).sort()).toEqual(['204', '401', '403', '413', '429'])

    const count = document.paths['/users/count']!.get as any
    expect(count.tags).toEqual(['Stats'])
    expect(count.security).toBeUndefined()
    expect(count.responses[403]).toBeUndefined()

    expect((document.paths['/old']!.get as any).responses[301]).toMatchObject({ description: 'Redirect' })
    expect(Object.keys((document.paths['/imports']!.post as any).responses)).toEqual(['202', '413'])
    expect(Object.keys(document.paths['/files/{path}']!).sort()).toEqual([
      'delete',
      'get',
      'patch',
      'post',
      'put',
    ])
    expect((document.paths['/files/{path}']!.put as any).operationId).toBe('MiscController_files_put')
  })

  test('shared definitions move to components, and other schema libraries use toJsonSchema', async () => {
    const fake = (json: object | undefined) =>
      ({
        '~standard': {
          version: 1,
          vendor: 'fake',
          validate: (value: unknown) => ({ value }),
          ...(json ? { jsonSchema: { input: () => json, output: () => json } } : {}),
        },
      }) as any
    const withDefs = (kind: string) =>
      fake({
        $schema: 'x',
        type: 'object',
        properties: { owner: { $ref: '#/$defs/Owner' } },
        $defs: { Owner: { type: 'object', title: kind } },
      })
    const plain = fake(undefined)

    @Controller('things')
    class ThingController {
      @Get('a', { response: withDefs('first') })
      a() {}

      @Get('b', { response: withDefs('first') })
      b() {}

      @Get('c', { response: withDefs('second') })
      c() {}

      @Post('d', { body: plain })
      d() {}

      @Post('e', { body: plain, response: plain })
      e() {}
    }
    const app = await createApp({ controllers: [ThingController], logger: false })
    const unconverted: string[] = []
    const document = createOpenApiDocument(app, {
      info: { title: 'T', version: '1' },
      toJsonSchema: (_schema, direction) =>
        direction === 'input' ? { type: 'object', title: 'converted' } : undefined,
      onUnconverted: (where) => unconverted.push(where),
    })
    const schemaOf = (path: string) =>
      (document.paths[path]!.get as any).responses[200].content['application/json'].schema
    expect(schemaOf('/things/a')).toEqual({
      type: 'object',
      properties: { owner: { $ref: '#/components/schemas/Owner' } },
    })
    expect(schemaOf('/things/b').properties.owner.$ref).toBe('#/components/schemas/Owner')
    expect(schemaOf('/things/c').properties.owner.$ref).toBe('#/components/schemas/Owner2')
    expect(document.components.schemas).toMatchObject({
      Owner: { title: 'first' },
      Owner2: { title: 'second' },
    })
    expect(
      (document.paths['/things/d']!.post as any).requestBody.content['application/json'].schema.title,
    ).toBe('converted')
    expect(unconverted).toEqual(['ThingController.e response'])
    expect((await new Validator().validate(structuredClone(document) as any)).valid).toBe(true)
  })

  test('the plugin serves the document and a Swagger UI page, behind optional middleware', async () => {
    class MemoryLogger extends Logger {
      warnings: Array<{ message: string; fields?: LogFields }> = []
      debug() {}
      info() {}
      warn(message: string, fields?: LogFields) {
        this.warnings.push({ message, fields })
      }
      error() {}
    }
    const logger = new MemoryLogger()
    const app = await createApp({
      controllers: [UserController],
      plugins: [openapi({ ...options, ui: 'docs' })],
      logger,
    })
    const first = await app.request('/openapi.json')
    expect(first.status).toBe(200)
    const document = (await first.json()) as any
    expect(document).toMatchObject({ openapi: '3.1.0', info: { title: 'Test API' } })
    expect(Object.keys(document.paths)).not.toContain('/openapi.json')
    expect(await (await app.request('/openapi.json')).json()).toEqual(document)
    expect(logger.warnings).toEqual([])

    const page = await app.request('/docs')
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('/openapi.json')

    const secured = await createApp({
      controllers: [UserController],
      plugins: [
        openapi({
          ...options,
          path: 'internal/api.json',
          middleware: [basicAuth({ username: 'docs', password: 'test-only' })],
        }),
      ],
      logger: false,
    })
    expect((await secured.request('/internal/api.json')).status).toBe(401)
    expect((await secured.request('/docs')).status).toBe(404)
  })

  test('with `apiVersion`, a request cannot ask for the document of another version', async () => {
    @Controller('/things')
    class ThingController {
      @Version('1')
      @Get('/')
      one() {}
      @Version('2')
      @Get('/unreleased')
      two() {}
    }
    const paths = async (apiVersion: string | undefined, search: string) => {
      const app = await createApp({
        controllers: [ThingController],
        versioning: { type: 'header', header: 'x-api-version' },
        plugins: [openapi({ ...options, ...(apiVersion ? { apiVersion } : {}) })],
        logger: false,
      })
      return Object.keys(((await (await app.request(`/openapi.json${search}`)).json()) as any).paths)
    }
    expect(await paths('1', '?version=2')).toEqual(['/things'])
    expect(await paths('1', '')).toEqual(['/things'])
    expect(await paths(undefined, '?version=2')).toEqual(['/things/unreleased'])
  })

  test('the page loads one fixed version that the browser checks, or what the app serves', async () => {
    const page = async (extra: object) => {
      const app = await createApp({
        controllers: [UserController],
        plugins: [openapi({ ...options, ui: 'docs', ...extra })],
        logger: false,
      })
      return (await app.request('/docs')).text()
    }
    const loaded = (html: string) => html.match(/<(?:script src|link)[^>]*>/g)!
    const usual = loaded(await page({}))
    expect(usual).toHaveLength(2)
    for (const tag of usual) {
      expect(tag).toMatch(
        /swagger-ui-dist@\d+\.\d+\.\d+\/swagger-ui[^"]*" integrity="sha384-[^"]{64}" crossorigin/,
      )
    }
    const own = loaded(await page({ uiAssets: '/swagger/' }))
    expect(own.join()).toContain('href="/swagger/swagger-ui.css"')
    expect(own.join()).toContain('src="/swagger/swagger-ui-bundle.js"')
    expect(own.join()).not.toMatch(/integrity|https:/)
  })
})
