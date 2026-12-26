// API versions: in the path, in a header, or in the Accept header.
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { createClient } from '../../src/client/index.js'
import { createClientManifest } from '../../src/client/manifest.js'
import {
  All,
  Controller,
  createApp,
  Get,
  Injectable,
  type Middleware,
  Use,
  Version,
} from '../../src/index.js'
import { createOpenApiDocument, openapi } from '../../src/openapi/index.js'

@Controller({ path: 'users', version: '1' })
class UsersV1 {
  @Get()
  list() {
    return { version: 1 }
  }

  @Get('count')
  @Version('2') // replaces the controller's version for this route
  count() {
    return { count: 2 }
  }
}

const calls: string[] = []

@Injectable()
class Mark implements Middleware {
  async use(_c: unknown, next: () => Promise<void>) {
    calls.push('v2 middleware')
    await next()
  }
}

@Controller({ path: 'users', version: '2' })
@Use(Mark)
class UsersV2 {
  @Get('', { response: z.object({ version: z.number() }) })
  list() {
    return { version: 2 }
  }
}

@Controller('status')
class StatusController {
  @Get()
  status() {
    return { ok: true }
  }
}

@Controller('reports')
class ReportController {
  @Get()
  @Version(['1', '2'])
  list() {
    return { reports: 'both' }
  }

  @Get('latest')
  latest() {
    return { reports: 'any version' }
  }
}

const controllers = [UsersV1, UsersV2, StatusController, ReportController]
const read = async (response: Response | Promise<Response>) => {
  const resolved = await response
  return resolved.status === 200 ? await resolved.json() : resolved.status
}

describe('path versioning', () => {
  test('the version is a path segment after the app prefix', async () => {
    const app = await createApp({ controllers, versioning: { type: 'path' }, prefix: 'api', logger: false })

    expect(await read(app.request('/api/v1/users'))).toEqual({ version: 1 })
    expect(await read(app.request('/api/v2/users'))).toEqual({ version: 2 })
    expect(await read(app.request('/api/v2/users/count'))).toEqual({ count: 2 })
    expect(await read(app.request('/api/v1/users/count'))).toBe(404)
    expect(await read(app.request('/api/users'))).toBe(404)
    // A route without a version has none in its path.
    expect(await read(app.request('/api/status'))).toEqual({ ok: true })
    expect(await read(app.request('/api/v1/reports'))).toEqual({ reports: 'both' })
    expect(await read(app.request('/api/v2/reports'))).toEqual({ reports: 'both' })

    expect(app.routes().map((route) => [route.path, route.version])).toEqual([
      ['/api/v1/users', '1'],
      ['/api/v2/users/count', '2'],
      ['/api/v2/users', '2'],
      ['/api/status', undefined],
      ['/api/v1/reports', '1'],
      ['/api/v2/reports', '2'],
      ['/api/reports/latest', undefined],
    ])
  })

  test('`prefix` changes what stands before the version, and `defaultVersion` gives the rest one', async () => {
    const app = await createApp({
      controllers,
      versioning: { type: 'path', prefix: 'version-', defaultVersion: '1' },
      logger: false,
    })
    expect(await read(app.request('/version-2/users'))).toEqual({ version: 2 })
    expect(await read(app.request('/version-1/status'))).toEqual({ ok: true })
    expect(await read(app.request('/status'))).toBe(404)
  })
})

describe('header versioning', () => {
  const build = () =>
    createApp({ controllers, versioning: { type: 'header', header: 'x-api-version' }, logger: false })
  const version = (value: string) => ({ headers: { 'x-api-version': value } })

  test('one path answers with the version the header names', async () => {
    const app = await build()
    calls.length = 0

    expect(await read(app.request('/users', version('1')))).toEqual({ version: 1 })
    expect(calls).toEqual([]) // the middleware of version 2 did not run for version 1
    expect(await read(app.request('/users', version('2')))).toEqual({ version: 2 })
    expect(calls).toEqual(['v2 middleware'])
    expect(await read(app.request('/users/count', version('2')))).toEqual({ count: 2 })
    expect(await read(app.request('/users/count', version('1')))).toBe(404)
  })

  test('a request without the header, or with an unknown version, gets only routes without a version', async () => {
    const app = await build()

    const missing = await app.request('/users')
    expect(missing.status).toBe(404)
    expect(missing.headers.get('content-type')).toBe('application/problem+json')
    expect(await read(app.request('/users', version('3')))).toBe(404)

    expect(await read(app.request('/status'))).toEqual({ ok: true })
    expect(await read(app.request('/status', version('2')))).toEqual({ ok: true })
    expect(await read(app.request('/reports', version('2')))).toEqual({ reports: 'both' })
  })

  test('a route without a version on the same path answers what the versions leave', async () => {
    @Controller('items')
    class Items {
      @Get()
      any() {
        return { items: 'no version' }
      }

      @Get()
      @Version('2')
      two() {
        return { items: 2 }
      }
    }
    const app = await createApp({
      controllers: [Items],
      versioning: { type: 'header', header: 'x-api-version' },
      logger: false,
    })
    expect(await read(app.request('/items', version('2')))).toEqual({ items: 2 })
    expect(await read(app.request('/items', version('1')))).toEqual({ items: 'no version' })
    expect(await read(app.request('/items'))).toEqual({ items: 'no version' })
  })

  test('an @All() without a version answers what is left, and stays in front of a wider one', async () => {
    @Controller('a')
    class Rest {
      @All()
      rest() {
        return 'rest'
      }
    }
    @Controller({ path: 'a', version: '1' })
    class One {
      @Get()
      one() {
        return 'one'
      }
    }
    @Controller()
    class Wide {
      @All('*')
      wide() {
        return 'wide'
      }
    }
    const app = await createApp({
      controllers: [Rest, One, Wide],
      versioning: { type: 'header', header: 'x-api-version' },
      logger: false,
    })
    const text = async (init?: RequestInit) => (await app.request('/a', init)).text()
    expect(await text(version('1'))).toBe('one')
    expect(await text({ ...version('1'), method: 'DELETE' })).toBe('rest')
    expect(await text(version('2'))).toBe('rest')
    expect(await text()).toBe('rest')
    expect(await (await app.request('/b')).text()).toBe('wide')
  })

  test('two routes for one path and one version stop the boot', async () => {
    @Controller({ path: 'users', version: '1' })
    class Again {
      @Get()
      list() {
        return []
      }
    }
    await expect(
      createApp({
        controllers: [UsersV1, Again],
        versioning: { type: 'header', header: 'x-api-version' },
        logger: false,
      }),
    ).rejects.toThrow(
      /duplicate route GET \/users \(UsersV1\.list, version 1\) and GET \/users \(Again\.list, version 1\)/,
    )
  })
})

describe('media-type versioning', () => {
  test('the version is a parameter of the Accept header', async () => {
    const app = await createApp({ controllers, versioning: { type: 'media-type' }, logger: false })
    const accept = (value: string) => ({ headers: { accept: value } })

    expect(await read(app.request('/users', accept('application/json;v=1')))).toEqual({ version: 1 })
    expect(await read(app.request('/users', accept('text/html, application/json; v=2')))).toEqual({
      version: 2,
    })
    expect(await read(app.request('/users', accept('application/json')))).toBe(404)
  })

  test('`key` names the parameter', async () => {
    const app = await createApp({
      controllers,
      versioning: { type: 'media-type', key: 'version=' },
      logger: false,
    })
    const response = app.request('/users', { headers: { accept: 'application/json;version=2' } })
    expect(await read(response)).toEqual({ version: 2 })
  })
})

test('a version without `versioning` stops the boot and says what to add', async () => {
  await expect(createApp({ controllers: [UsersV1], logger: false })).rejects.toThrow(
    /UsersV1\.list has a version, but the app has no versioning\. Add `versioning: \{ type: 'path' \}`/,
  )
})

describe('versions in the OpenAPI document', () => {
  const info = { title: 'Versions', version: '1.0.0' }

  test('with path versioning every version is in one document', async () => {
    const app = await createApp({ controllers, versioning: { type: 'path' }, logger: false })
    const document = createOpenApiDocument(app, { info })
    expect(Object.keys(document.paths)).toEqual([
      '/v1/users',
      '/v2/users/count',
      '/v2/users',
      '/status',
      '/v1/reports',
      '/v2/reports',
      '/reports/latest',
    ])
    expect(document.paths['/v2/users']?.get?.['x-api-version']).toBe('2')
    expect(document.paths['/status']?.get).not.toHaveProperty('x-api-version')
  })

  test('with header versioning each version has a document, and the header is a parameter', async () => {
    const app = await createApp({
      controllers,
      versioning: { type: 'header', header: 'x-api-version' },
      plugins: [openapi({ info })],
      logger: false,
    })
    type Operation = { operationId: string; parameters?: Array<{ name: string; schema: { enum: string[] } }> }
    const paths = async (query: string) =>
      (
        (await (await app.request(`/openapi.json${query}`)).json()) as {
          paths: Record<string, { get: Operation }>
        }
      ).paths

    const one = await paths('?version=1')
    expect(one['/users']?.get.operationId).toBe('UsersV1_list')
    expect(one['/users']?.get.parameters).toEqual([
      {
        name: 'x-api-version',
        in: 'header',
        required: true,
        description: 'The API version',
        schema: { type: 'string', enum: ['1'] },
      },
    ])
    expect(Object.keys(one)).toEqual(['/users', '/status', '/reports', '/reports/latest'])

    const two = await paths('?version=2')
    expect(two['/users']?.get.operationId).toBe('UsersV2_list')
    expect(Object.keys(two)).toEqual(['/users/count', '/users', '/status', '/reports', '/reports/latest'])

    // Without a version, the document cannot hold both: the route declared last is in it.
    expect((await paths(''))['/users']?.get.operationId).toBe('UsersV2_list')
  })
})

describe('versions in the typed client', () => {
  type Api = { one: typeof UsersV1; two: typeof UsersV2 }
  const api = { one: UsersV1, two: UsersV2 }

  test('with header versioning the manifest holds the header of each route', async () => {
    const app = await createApp({
      controllers,
      versioning: { type: 'header', header: 'x-api-version' },
      logger: false,
    })
    const manifest = createClientManifest(app, api)
    expect(manifest.one?.list).toEqual({ method: 'GET', path: '/users', headers: { 'x-api-version': '1' } })
    expect(manifest.two?.list).toEqual({ method: 'GET', path: '/users', headers: { 'x-api-version': '2' } })

    const client = createClient<Api>(manifest, { fetch: (url, init) => app.request(url, init) })
    expect(await client.one.list()).toEqual({ version: 1 })
    expect(await client.two.list()).toEqual({ version: 2 })
    expect(await client.one.count()).toEqual({ count: 2 })
  })

  test('with media-type versioning the client asks through Accept, with path versioning through the path', async () => {
    const media = await createApp({ controllers, versioning: { type: 'media-type' }, logger: false })
    const mediaClient = createClient<Api>(createClientManifest(media, api), {
      fetch: (url, init) => media.request(url, init),
    })
    expect(await mediaClient.two.list()).toEqual({ version: 2 })

    const path = await createApp({ controllers, versioning: { type: 'path' }, logger: false })
    const manifest = createClientManifest(path, api)
    expect(manifest.two?.list).toEqual({ method: 'GET', path: '/v2/users' })
    const pathClient = createClient<Api>(manifest, { fetch: (url, init) => path.request(url, init) })
    expect(await pathClient.one.list()).toEqual({ version: 1 })
  })
})
