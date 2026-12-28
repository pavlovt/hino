import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context, Next } from 'hono'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { type BracemlOptions, braceml } from '../../src/braceml/index.js'
import {
  type App,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  NotFoundException,
  type OnRequestEnd,
  Render,
  Scope,
} from '../../src/index.js'

const views = fileURLToPath(new URL('./views', import.meta.url))
const globals = { site: 'Blog', shout: (text: string) => text.toUpperCase() }

const posts = [{ id: 1, title: 'One <b>', body: 'hello' }]
const byId = { params: z.object({ id: z.coerce.number().int() }) }

@Controller()
class BlogController {
  @Get()
  @Render('home')
  home() {
    return { posts }
  }

  @Get('posts/:id', byId)
  @Render('posts/show')
  show({ params }: Input<typeof byId>) {
    const post = posts.find((candidate) => candidate.id === params.id)
    if (!post) throw new NotFoundException(`No post ${params.id}`)
    return { post }
  }
}

const build = (
  options: Partial<BracemlOptions> = {},
  controllers: Array<new () => object> = [BlogController],
) => createApp({ controllers, plugins: [braceml({ views, globals, ...options })], logger: false })

/** The text of the page without the white space between tags. */
const page = async (response: Response) => (await response.text()).replace(/>\s+</g, '><').trim()

describe('braceml()', () => {
  test('renders the view of a route with its data, the layout and the globals', async () => {
    const app = await build()

    const home = await app.request('/')
    expect(home.headers.get('content-type')).toBe('text/html; charset=UTF-8')
    expect(await page(home)).toBe(
      '<!DOCTYPE html><html lang="en"><head><title>Posts · Blog</title></head><body><main>' +
        '<h1>Posts</h1><p><a href="/posts/1">One &lt;b&gt;</a></p></main></body></html>',
    )
    // A view in a folder, and a helper function from the globals.
    expect(await page(await app.request('/posts/1'))).toContain(
      '<article><h1>One &lt;b&gt;</h1><p>HELLO</p></article>',
    )
  })

  test('globals can come from the request', async () => {
    const app = await build({
      globals: (c: Context) => ({ ...globals, user: { name: c.req.header('x-user') ?? 'nobody' } }),
    })
    expect(await page(await app.request('/', { headers: { 'x-user': 'Ada' } }))).toContain(
      '<p class="user">Signed in as Ada</p>',
    )
    // Asynchronous too, as a look-up of the session would be.
    const slow = await build({ globals: async () => ({ ...globals, user: { name: 'Bob' } }) })
    expect(await page(await slow.request('/'))).toContain('Signed in as Bob')
  })

  test('errors are shown with the error views, with the problem as their data', async () => {
    const app = await build({ errorViews: { 404: 'not-found', default: 'error' } })

    const missing = await app.request('/posts/2')
    expect(missing.status).toBe(404)
    expect(await page(missing)).toContain('<h1>Not found</h1><p class="detail">No post 2</p>')

    const invalid = await app.request('/posts/abc')
    expect(invalid.status).toBe(400)
    const html = await page(invalid)
    expect(html).toContain('<h1>400 Bad Request</h1>')
    expect(html).toMatch(/<ul><li>params id: .+<\/li><\/ul>/)

    const nowhere = await app.request('/nowhere', { headers: { accept: 'text/html' } })
    expect(nowhere.status).toBe(404)
    expect(await page(nowhere)).toContain('<p class="detail">No route for GET /nowhere</p>')
    expect((await app.request('/nowhere')).headers.get('content-type')).toBe('application/problem+json')
  })

  test.each([
    ['without middleware', []],
    ['with middleware', [(_c: Context, next: Next) => next()]],
  ])(
    'the globals of an error view may need a provider that the request gives back, %s',
    async (_name, middleware) => {
      const log: string[] = []

      @Injectable({ scope: Scope.REQUEST })
      class Unit implements OnRequestEnd {
        readonly name = 'Ada'

        onRequestEnd(error?: unknown) {
          log.push(error ? `ended with ${(error as Error).message}` : 'ended')
        }
      }
      let app: App | undefined
      app = await createApp({
        controllers: [BlogController],
        middleware,
        logger: false,
        plugins: [
          braceml({
            views,
            globals: (c) => ({ ...globals, user: { name: app!.resolve(Unit, c).name } }),
            errorViews: { default: 'error' },
          }),
        ],
      })
      const missing = await app.request('/posts/2')
      expect(missing.status).toBe(404)
      expect(await page(missing)).toContain('<h1>404 Not Found</h1>')
      expect(log).toEqual(['ended with No post 2'])

      // Nor is there a route that would end the request.
      for (const method of ['GET', 'HEAD']) {
        log.length = 0
        const nowhere = await app.request('/nowhere', { method, headers: { accept: 'text/html' } })
        expect(nowhere.status).toBe(404)
        if (method === 'GET') expect(await page(nowhere)).toContain('No route for GET /nowhere')
        expect(log).toEqual(['ended'])
      }
    },
  )

  test('a view that is missing or does not compile stops the boot', async () => {
    @Controller()
    class Missing {
      @Get('missing')
      @Render('nowhere/at-all')
      page() {}
    }
    await expect(build({}, [Missing])).rejects.toThrow(
      /^hino: GET \/missing \(Missing\.page\): the view 'nowhere\/at-all' cannot be used: there is no .+at-all\.braceml$/,
    )

    @Controller()
    class Broken {
      @Get('broken')
      @Render('broken')
      page() {}
    }
    await expect(build({}, [Broken])).rejects.toThrow(/the view 'broken' cannot be used: Unclosed '\{'/)

    await expect(build({ errorViews: { default: 'no-such-error-view' } })).rejects.toThrow(
      /^hino: braceml\(\): the error view 'no-such-error-view' cannot be used: there is no /,
    )
    await expect(build({ errorViews: { 500: 'broken' } })).rejects.toThrow(
      /the error view 'broken' cannot be used/,
    )
  })

  test('a view outside the folder stops the boot, as rendering refuses it', async () => {
    const base = mkdtempSync(join(tmpdir(), 'hino-views-'))
    try {
      const inside = join(base, 'views')
      for (const folder of ['views', 'views-more', 'views/sub']) mkdirSync(join(base, folder))
      for (const file of ['outside', 'views-more/page', 'views/sub/page', 'views/..odd']) {
        writeFileSync(join(base, `${file}.braceml`), "p 'hello'")
      }
      // A junction needs no rights on Windows, and is a plain link elsewhere.
      symlinkSync(join(base, 'views-more'), join(inside, 'linked'), 'junction')
      symlinkSync(join(inside, 'sub'), join(inside, 'alias'), 'junction')
      symlinkSync(inside, join(base, 'link-to-views'), 'junction')
      const boot = (view: string, folder = inside) => {
        @Controller()
        class Pages {
          @Get('page')
          @Render(view)
          page() {}
        }
        return build({ views: folder }, [Pages])
      }
      for (const view of ['../outside', '../views-more/page', 'linked/page']) {
        await expect(boot(view), view).rejects.toThrow(/cannot be used: .+ is outside the views folder/)
      }
      await expect(build({ views: inside, errorViews: { 404: '../outside' } }, [])).rejects.toThrow(
        /the error view '..\/outside' cannot be used: .+ is outside the views folder/,
      )
      // What stays inside boots and is rendered, also through a link, and when the folder is one.
      for (const [view, folder] of [
        ['sub/../sub/page', inside],
        ['alias/page', inside],
        ['..odd', inside],
        ['sub/page', join(base, 'link-to-views')],
      ] as const) {
        const answer = await (await boot(view, folder)).request('/page')
        expect([answer.status, await page(answer)], view).toEqual([200, '<p>hello</p>'])
      }
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  test('a folder without a name stops the boot: it would be the working directory', () => {
    for (const empty of ['', undefined]) {
      expect(() => braceml({ views: empty as string })).toThrow(/^hino: braceml\(\) needs `views`/)
    }
  })

  test('a mistake that only shows when the view is rendered is a 500, with the error page', async () => {
    @Controller()
    class Pages {
      @Get('uses-missing')
      @Render('uses-missing')
      page() {}
    }
    // A component can also come with the data, so a missing one is not known at boot.
    const app = await build({ errorViews: { default: 'error' } }, [Pages])
    const response = await app.request('/uses-missing')
    expect(response.status).toBe(500)
    expect(await page(response)).toContain('<h1>500 Internal Server Error</h1>')
  })

  test('strict: a name that is in neither the data nor the globals is an error', async () => {
    @Controller()
    class Pages {
      @Get('typo')
      @Render('not-found') // reads `detail`, which this handler does not give
      page() {
        return {}
      }
    }
    const loose = await build({}, [Pages])
    expect((await loose.request('/typo')).status).toBe(200)
    const strict = await build({ strict: true }, [Pages])
    expect((await strict.request('/typo')).status).toBe(500)
  })
})
