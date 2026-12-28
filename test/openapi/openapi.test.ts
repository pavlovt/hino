import { Validator } from '@seriousme/openapi-schema-validator'
import { basicAuth } from 'hono/basic-auth'
import { cors } from 'hono/cors'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  All,
  type App,
  type AppOptions,
  Controller,
  createApp,
  Delete,
  type ExecutionContext,
  Get,
  HttpCode,
  type Input,
  type LogFields,
  Logger,
  Post,
  Public,
  Redirect,
  UnauthorizedException,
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
  type OpenApiPluginOptions,
  openapi,
} from '../../src/openapi/index.js'
import { rateLimit } from '../../src/rate-limit/index.js'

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

describe('what the document makes of', () => {
  const info = { title: 'T', version: '1' }
  const json = (schema: object) =>
    ({
      '~standard': {
        version: 1,
        vendor: 'fake',
        validate: (value: unknown) => ({ value }),
        jsonSchema: { input: () => schema, output: () => schema },
      },
    }) as any
  const documentOf = async (controller: any, more: object = {}, appOptions: Partial<AppOptions> = {}) => {
    const app = await createApp({ controllers: [controller], logger: false, ...appOptions })
    const document = createOpenApiDocument(app, { info, ...more })
    expect((await new Validator().validate(structuredClone(document) as any)).errors ?? []).toEqual([])
    return document as any
  }

  test('@ApiSecurity() on a route without guards, whose middleware asks for a token', async () => {
    @Controller('a')
    @ApiSecurity('bearer')
    class A {
      @Get('class')
      byClass() {}
      @Get('own')
      @ApiSecurity('apiKey')
      own() {}
      @Get('public')
      @Public()
      open() {}
    }
    @Controller('b')
    class B {
      @Get()
      plain() {}
    }
    const { paths } = await documentOf(A, options)
    expect(paths['/a/class'].get.security).toEqual([{ bearer: [] }])
    expect(paths['/a/own'].get.security).toEqual([{ apiKey: [] }])
    expect(paths['/a/public'].get.security).toBeUndefined()
    // What that middleware answers is not known.
    expect(Object.keys(paths['/a/class'].get.responses)).toEqual(['200'])
    // The default of the options is for routes with guards.
    expect((await documentOf(B, options)).paths['/b'].get.security).toBeUndefined()
  })

  test('a reference to a part of a shared definition', async () => {
    const withUser = (type: string) =>
      json({
        type: 'object',
        properties: { id: { $ref: '#/$defs/User/properties/id' } },
        $defs: { User: { type: 'object', properties: { id: { type } } } },
      })
    const throughBox = (type: string) =>
      json({
        $ref: '#/$defs/Box',
        $defs: {
          Box: { type: 'object', properties: { id: { $ref: '#/$defs/Person/properties/id' } } },
          Person: { type: 'object', properties: { id: { type } } },
        },
      })
    @Controller()
    class Users {
      @Get('a', { response: withUser('string') })
      a() {}
      @Get('b', { response: withUser('integer') })
      b() {}
      @Get('c', { response: throughBox('string') })
      c() {}
      @Get('d', { response: throughBox('integer') })
      d() {}
    }
    const { paths, components } = await documentOf(Users)
    const schemaOf = (path: string) => paths[path].get.responses[200].content['application/json'].schema
    expect(schemaOf('/a').properties.id.$ref).toBe('#/components/schemas/User/properties/id')
    expect(schemaOf('/b').properties.id.$ref).toBe('#/components/schemas/User2/properties/id')
    expect(schemaOf('/c').$ref).toBe('#/components/schemas/Box')
    expect(schemaOf('/d').$ref).toBe('#/components/schemas/Box2')
    expect(components.schemas.Box2.properties.id.$ref).toBe('#/components/schemas/Person2/properties/id')
  })

  test('a colon that is a text of the path', async () => {
    @Controller()
    class Items {
      @Get('items:batchGet')
      batch() {
        return 'batch'
      }
      @Get('items/:id')
      one() {}
    }
    const { paths } = await documentOf(Items)
    expect(Object.keys(paths)).toEqual(['/items:batchGet', '/items/{id}'])
    expect(paths['/items:batchGet'].get.parameters).toBeUndefined()
    const app = await createApp({ controllers: [Items], logger: false })
    expect((await app.request('/items:batchGet')).status).toBe(200)
  })

  test('several optional parameters: the paths that the route answers, and no two alike', async () => {
    @Controller()
    class Items {
      @Get('two/:a?/:b{[0-9]+}?')
      two() {}
      @Get('text/:a?/x/:b?')
      text() {}
      @Get(':a?')
      root() {}
    }
    const { paths } = await documentOf(Items)
    expect(Object.keys(paths)).toEqual([
      '/two',
      '/two/{a}',
      '/two/{a}/{b}',
      '/text',
      '/text/{a}',
      '/text/{a}/x',
      '/text/{a}/x/{b}',
      '/',
      '/{a}',
    ])
    expect(paths['/two/{a}'].get.parameters).toMatchObject([{ name: 'a', in: 'path' }])
  })

  test('a file in a body of several schemas', async () => {
    const named = z.object({ name: z.string() })
    const file = { type: 'string', format: 'binary', contentMediaType: 'image/png' }
    @Controller()
    class Files {
      @Post('and', { body: named.and(z.object({ image: z.file().mime('image/png') }).meta({ id: 'Image' })) })
      and() {}
      @Post('field', {
        body: json({ type: 'object', properties: { image: { allOf: [file, { maxLength: 9 }] } } }),
      })
      field() {}
      @Post('self', {
        body: json({
          $ref: '#/$defs/Node',
          $defs: { Node: { allOf: [{ $ref: '#/$defs/Node' }, { type: 'object', properties: { file } }] } },
        }),
      })
      self() {}
    }
    const { paths } = await documentOf(Files)
    for (const [path, field] of [
      ['/and', 'image'],
      ['/field', 'image'],
      ['/self', 'file'],
    ] as const) {
      const { content } = paths[path].post.requestBody
      expect(Object.keys(content), path).toEqual(['multipart/form-data'])
      expect(content['multipart/form-data'].encoding, path).toEqual({ [field]: { contentType: 'image/png' } })
    }
  })

  test('two routes at one path and method: the one that answers', async () => {
    @Controller('things')
    class Things {
      @Get()
      rest() {
        return 'rest'
      }
      @Version('2')
      @Get()
      second() {
        return 'second'
      }
      @Get('one')
      one() {
        return 'one'
      }
      @All('one')
      others() {
        return 'others'
      }
      @Get('files')
      files() {
        return 'files'
      }
      @Get('files/:id?')
      file() {
        return 'file'
      }
    }
    const versioning = { type: 'header', header: 'x-api-version' } as const
    const app = await createApp({ controllers: [Things], versioning, logger: false })
    const get = async (path: string) =>
      (await app.request(path, { headers: { 'x-api-version': '2' } })).text()
    const { paths } = await documentOf(Things, { apiVersion: '2' }, { versioning })
    for (const [path, handler] of [
      ['/things', 'second'],
      ['/things/one', 'one'],
      ['/things/files', 'files'],
    ] as const) {
      expect(await get(path), path).toContain(handler)
      expect(paths[path].get.operationId, path).toBe(`Things_${handler}`)
    }
    expect(paths['/things/one'].post.operationId).toBe('Things_others_post')
    expect(paths['/things/files/{id}'].get.operationId).toBe('Things_file')
  })

  describe('several routes that meet at one path and method', () => {
    const versioning = { type: 'header', header: 'x-api-version' } as const
    const idOf = async (controller: any, path: string, more: object = {}, method = 'get') =>
      (await documentOf(controller, more, { versioning })).paths[path]?.[method]?.operationId
    const answers = async (controller: any, path: string) => {
      const app = await createApp({ controllers: [controller], versioning, logger: false })
      return (await app.request(path, { headers: { 'x-api-version': '2' } })).text()
    }

    test('a list of routes has the versioned one too', async () => {
      @Controller()
      class Listed {
        @Get('t')
        rest() {}
        @Version('2')
        @Get('t')
        two() {}
      }
      const app = await createApp({ controllers: [Listed], versioning, logger: false })
      const document = createOpenApiDocument(app.routes(), { info, apiVersion: '2' }) as any
      expect(document.paths['/t'].get.operationId).toBe('Listed_two')
    })

    test('a hidden parameter does not hide a `*` or `{.+}` behind it, which takes more', async () => {
      @Controller()
      class Wide {
        @Get('d/:path')
        @ApiExcludeEndpoint()
        one() {
          return 'one'
        }
        @Get('d/*')
        tree() {
          return 'tree'
        }
        @Get('e/:id')
        @ApiExcludeEndpoint()
        short() {
          return 'short'
        }
        @Get('e/:id{.+}')
        deep() {
          return 'deep'
        }
      }
      expect(await answers(Wide, '/d/a/b')).toContain('tree')
      expect(await answers(Wide, '/e/a/b')).toContain('deep')
      expect(await idOf(Wide, '/d/{path}')).toBe('Wide_tree')
      expect(await idOf(Wide, '/e/{id}')).toBe('Wide_deep')
    })

    test('patterns that differ: the one in front, with a version or without', async () => {
      @Controller()
      class A {
        @Get('files/:id?')
        rest() {
          return 'rest'
        }
        @Version('2')
        @Get('files')
        two() {
          return 'two'
        }
      }
      @Controller()
      class B {
        @Get('files')
        rest() {
          return 'rest'
        }
        @Version('2')
        @Get('files/:id?')
        two() {
          return 'two'
        }
      }
      for (const [controller, name] of [
        [A, 'A'],
        [B, 'B'],
      ] as const) {
        expect(await answers(controller, '/files')).toContain('rest')
        expect(await idOf(controller, '/files', { apiVersion: '2' })).toBe(`${name}_rest`)
      }
    })

    test('a route that is not in the document hides the one behind it', async () => {
      @Controller()
      class Hidden {
        @Get('files')
        @ApiExcludeEndpoint()
        files() {
          return 'files'
        }
        @Get('files/:id?')
        file() {
          return 'file'
        }
        @Version('1')
        @Get('old')
        @ApiExcludeEndpoint()
        old() {}
        @Get('old')
        current() {}
      }
      expect(await answers(Hidden, '/files')).toContain('files')
      expect(await idOf(Hidden, '/files')).toBeUndefined()
      expect(await idOf(Hidden, '/files/{id}')).toBe('Hidden_file')
      // It hides nothing from who asks for no version.
      expect(await idOf(Hidden, '/old')).toBe('Hidden_current')
      expect(await idOf(Hidden, '/old', { apiVersion: '1' })).toBeUndefined()

      // A page and a socket are no part of the API, and answer as well.
      const app = await createApp({ controllers: [Hidden], versioning, logger: false })
      for (const kind of ['view', 'socket'] as const) {
        const routes = app
          .routes()
          .filter((route) => route.path !== '/old')
          .map((route) => (route.handlerName === 'files' ? { ...route, kind } : route))
        expect(Object.keys(createOpenApiDocument(routes, { info }).paths), kind).toEqual(['/files/{id}'])
      }
    })

    test('an @All() behind a route of its version, with another version between them', async () => {
      @Controller()
      class C {
        @Version('1')
        @Get('o')
        one() {}
        @Version('2')
        @Get('o')
        two() {}
        @Version('1')
        @All('o')
        all() {}
      }
      expect(await idOf(C, '/o')).toBe('C_two')
      expect(await idOf(C, '/o', {}, 'post')).toBe('C_all_post')
    })

    test('a pattern in front of the same parameter without one: the one that takes more', async () => {
      @Controller()
      class D {
        @Get('u/:id{[0-9]+}')
        byNumber() {}
        @Get('u/:id')
        byName() {}
        @Get('all/:id{.+}')
        everything() {}
        @Get('all/:id')
        never() {}
      }
      expect(await idOf(D, '/u/{id}')).toBe('D_byName')
      expect(await idOf(D, '/all/{id}')).toBe('D_everything')
    })
  })

  test('a file behind a reference to a part of a shared definition', async () => {
    const file = { type: 'string', format: 'binary' }
    const refer = ($ref: string) =>
      json({
        type: 'object',
        properties: { image: { $ref } },
        $defs: {
          U: { type: 'object', properties: { pic: file, 'a/b': file, again: { $ref: '#/$defs/File' } } },
          File: file,
          Loop: { $ref: '#/$defs/Loop' },
        },
      })
    @Controller()
    class Files {
      @Post('pic', { body: refer('#/$defs/U/properties/pic') })
      pic() {}
      @Post('escaped', { body: refer('#/$defs/U/properties/a~1b') })
      escaped() {}
      @Post('again', { body: refer('#/$defs/U/properties/again') })
      again() {}
      @Post('loop', { body: refer('#/$defs/Loop') })
      loop() {}
      @Post('nowhere', { body: refer('#/$defs/U/properties/none/x') })
      nowhere() {}
    }
    const app = await createApp({ controllers: [Files], logger: false })
    const { paths } = createOpenApiDocument(app, { info }) as any
    const typeOf = (path: string) => Object.keys(paths[path].post.requestBody.content)
    for (const path of ['/pic', '/escaped', '/again'])
      expect(typeOf(path), path).toEqual(['multipart/form-data'])
    for (const path of ['/loop', '/nowhere']) expect(typeOf(path), path).toEqual(['application/json'])
  })
})

describe('who may read the document', () => {
  const swagger = '<html>'
  const bearer = ({ c }: ExecutionContext) => {
    if (c.req.header('authorization') !== 'Bearer ada') throw new UnauthorizedException()
    return true
  }
  const staff = ({ c }: ExecutionContext) => c.req.header('x-role') === 'staff'
  const signedIn = { authorization: 'Bearer ada' }
  const build = (extra: Partial<OpenApiPluginOptions> = {}, app: AppOptions = {}) =>
    createApp({
      controllers: [UserController],
      logger: false,
      ...app,
      plugins: [openapi({ ...options, ui: 'docs', ...extra }), ...(app.plugins ?? [])],
    })
  const statuses = async (app: App, paths: string[], headers: Record<string, string> = {}) => {
    const got: number[] = []
    for (const path of paths) got.push((await app.request(path, { headers })).status)
    return got
  }
  const both = ['/openapi.json', '/docs']

  test('the guards of the app run in front of the document and the page, then their own', async () => {
    const app = await build({ guards: [staff] }, { guards: [bearer], requireGuards: true })
    expect(await statuses(app, both)).toEqual([401, 401])
    expect(await statuses(app, both, signedIn)).toEqual([403, 403])
    expect(await statuses(app, both, { ...signedIn, 'x-role': 'staff' })).toEqual([200, 200])
    // Hono answers a HEAD as the GET.
    expect((await app.request('/openapi.json', { method: 'HEAD' })).status).toBe(401)
    expect(app.mounts()).toEqual([
      {
        path: '/openapi.json',
        public: false,
        guards: [bearer, staff],
        routes: [{ method: 'GET', path: '/openapi.json' }],
      },
      { path: '/docs', public: false, guards: [bearer, staff], routes: [{ method: 'GET', path: '/docs' }] },
    ])
    expect(app.plainRoutes()).toEqual([])
  })

  test('`public` runs none, and `requireGuards` asks for one or the other', async () => {
    const app = await build({ public: true }, { guards: [bearer], requireGuards: true })
    expect(await statuses(app, both)).toEqual([200, 200])
    expect(app.mounts().map((mount) => [mount.path, mount.public])).toEqual([
      ['/openapi.json', true],
      ['/docs', true],
    ])
    // Also where the guards are asked for every path that has no route.
    const strict = await build({ public: true }, { guards: [bearer], guardUnknownPaths: true })
    expect(await statuses(strict, [...both, '/docs/no'])).toEqual([200, 200, 401])

    await expect(build({}, { requireGuards: true })).rejects.toThrow(
      'these mounted routers have neither guards nor `public: true`:\n  /openapi.json\n  /docs',
    )
    await expect(
      build({ middleware: [async (_c, next) => next()] }, { requireGuards: true }),
    ).rejects.toThrow('/openapi.json')
    expect(await statuses(await build({ public: true }, { requireGuards: true }), both)).toEqual([200, 200])
  })

  test('the paths are outside of the prefix, and the guards cover nothing else of the app', async () => {
    @Controller('docs')
    class Docs {
      @Post()
      add() {
        return {}
      }
      @Get('guide')
      guide() {
        return {}
      }
    }
    for (const ui of ['docs', '/', 'docs/']) {
      const app = await build(
        { ui, path: 'docs/api.json', guards: [staff], uiAssets: '/docs/files' },
        { controllers: [Docs] },
      )
      app.hono.get('/docs/files/:name', (c) => c.text(swagger))
      const page = ui === '/' ? '/' : `/${ui}`
      expect([ui, await statuses(app, [page, '/docs/api.json'])]).toEqual([ui, [403, 403]])
      expect([ui, await statuses(app, [page, '/docs/api.json'], { 'x-role': 'staff' })]).toEqual([
        ui,
        [200, 200],
      ])
      expect(await statuses(app, ['/docs/guide', '/docs/files/logo.svg', '/docs/no'])).toEqual([
        200, 200, 404,
      ])
      const added = await app.request('/docs', { method: 'POST' })
      expect([added.status, added.headers.get('x-frame-options')]).toEqual([201, null])
    }
    const prefixed = await build({}, { prefix: 'api' })
    expect(await statuses(prefixed, [...both, '/api/openapi.json'])).toEqual([200, 200, 404])
  })

  test('a controller at the same path stops the boot, and one with another method works as before', async () => {
    const middleware = [cors(), basicAuth({ username: 'docs', password: 'test-only' })]
    for (const method of [Get, All]) {
      for (const path of ['openapi.json', 'docs']) {
        @Controller()
        class Same {
          @method(path)
          same() {}
        }
        await expect(build({}, { controllers: [Same] })).rejects.toThrow(
          `/${path} (Same.same) would never answer: a plugin such as openapi() has GET /${path} itself.`,
        )
        // Under a prefix it is another path.
        await (await build({}, { controllers: [Same], prefix: 'api' })).close()
      }
    }
    @Controller()
    class Other {
      @Post('docs')
      add() {
        return {}
      }
      @Delete('openapi.json')
      remove() {
        return { gone: true }
      }
      @Get(':name')
      any() {
        return {}
      }
    }
    const app = await build({ middleware }, { controllers: [Other] })
    expect((await app.request('/docs', { method: 'POST' })).status).toBe(201)
    expect((await app.request('/openapi.json', { method: 'DELETE' })).status).toBe(200)
    expect(await statuses(app, [...both, '/other'])).toEqual([401, 401, 200])
    expect((await app.request('/docs', { method: 'HEAD' })).status).toBe(401)
    for (const path of both) {
      const preflight = await app.request(path, { method: 'OPTIONS' })
      expect([preflight.status, preflight.headers.get('access-control-allow-origin')]).toEqual([204, '*'])
    }
    // Not the middleware, which is no route.
    expect(app.mounts().flatMap((mount) => mount.routes)).toEqual(
      both.map((path) => ({ method: 'GET', path })),
    )
  })

  test('the files of the page that the app serves are behind the same guards, those of others are not', async () => {
    const files = ['/swagger/swagger-ui.css', '/swagger/swagger-ui-bundle.js']
    const served = async (extra: Partial<OpenApiPluginOptions>) => {
      const app = await build(extra)
      app.hono.get('/swagger/:name', (c) => c.text(swagger))
      return app
    }
    for (const uiAssets of ['/swagger', 'swagger/', './swagger']) {
      const app = await served({ uiAssets, guards: [staff] })
      expect([uiAssets, await statuses(app, files)]).toEqual([uiAssets, [403, 403]])
      expect(await statuses(app, files, { 'x-role': 'staff' })).toEqual([200, 200])
      // No route of the plugin's own.
      expect(app.mounts().flatMap((mount) => mount.routes.map((route) => route.path))).toEqual(both)
    }
    expect(await statuses(await served({ uiAssets: '/swagger', public: true }), files)).toEqual([200, 200])
    const elsewhere = await served({ uiAssets: 'https://files.example/swagger', guards: [staff] })
    expect(await statuses(elsewhere, files)).toEqual([200, 200])
  })

  test('a rate limit counts the document and the page, and not what the page loads', async () => {
    const app = await build(
      { uiAssets: '/swagger', guards: [() => true] },
      { plugins: [rateLimit({ limit: 2, window: 60_000 })] },
    )
    app.hono.get('/swagger/:name', (c) => c.text(swagger))
    const load = ['/docs', '/swagger/swagger-ui.css', '/swagger/swagger-ui-bundle.js', '/openapi.json']
    expect(await statuses(app, load)).toEqual([200, 200, 200, 200])
    expect(await statuses(app, load)).toEqual([429, 200, 200, 429])
  })

  test('basicAuth in front of a public page asks for the name and the password alone', async () => {
    const app = await build(
      { public: true, middleware: [basicAuth({ username: 'docs', password: 'test-only' })] },
      { guards: [bearer], requireGuards: true },
    )
    const headers = { authorization: `Basic ${btoa('docs:test-only')}` }
    const asked = await app.request('/docs')
    expect([asked.status, asked.headers.get('www-authenticate')]).toEqual([401, 'Basic realm="Secure Area"'])
    expect(await statuses(app, both)).toEqual([401, 401])
    expect(await statuses(app, both, headers)).toEqual([200, 200])
  })

  test('middleware runs behind the guards, and answers a preflight', async () => {
    let ran = 0
    const app = await build(
      {
        middleware: [
          cors(),
          async (_c, next) => {
            ran++
            await next()
          },
        ],
      },
      { guards: [bearer] },
    )
    expect(await statuses(app, both)).toEqual([401, 401])
    expect(ran).toBe(0)
    expect(await statuses(app, both, signedIn)).toEqual([200, 200])
    expect(ran).toBe(2)
    const preflight = await app.request('/openapi.json', { method: 'OPTIONS' })
    expect([preflight.status, preflight.headers.get('access-control-allow-origin')]).toEqual([204, '*'])
  })

  test('the document has the routes of every controller, also of a plugin behind it', async () => {
    @Controller('late')
    class Late {
      @Get()
      list() {
        return []
      }
    }
    const app = await build({}, { plugins: [{ name: 'late', controllers: [Late] }] })
    const document = (await (await app.request('/openapi.json')).json()) as { paths: object }
    expect(Object.keys(document.paths)).toEqual(expect.arrayContaining(['/users', '/late']))
  })

  test('no other site may show the page in a frame, whatever policy the app has', async () => {
    const page = await (await build()).request('/docs')
    expect(page.headers.get('x-frame-options')).toBe('DENY')
    expect(page.headers.get('content-security-policy')).toBe("frame-ancestors 'none'")
    const strict = await build(
      {},
      {
        middleware: [
          async (c, next) => {
            c.header('content-security-policy', "default-src 'self'")
            await next()
          },
        ],
      },
    )
    expect((await strict.request('/docs')).headers.get('content-security-policy')).toBe(
      "default-src 'self', frame-ancestors 'none'",
    )
    expect((await strict.request('/openapi.json')).headers.get('x-frame-options')).toBeNull()
  })
})
