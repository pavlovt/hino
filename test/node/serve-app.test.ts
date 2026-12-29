import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Controller, createApp, Get } from '../../src/index.js'
import { listen, type ServeAppOptions, serveApp } from '../../src/node/index.js'

@Controller('api/books')
class Books {
  @Get()
  list() {
    return ['Dune']
  }
}

let folder: string
let root: string

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'hino-app-'))
  root = join(folder, 'dist')
  mkdirSync(join(root, 'assets'), { recursive: true })
  mkdirSync(join(root, '.well-known'))
  writeFileSync(join(folder, 'secret.txt'), 'KEEP-OUT')
  writeFileSync(join(root, 'index.html'), '<title>the app</title>')
  writeFileSync(join(root, 'favicon.svg'), '<svg/>')
  writeFileSync(join(root, '.env'), 'KEEP-OUT')
  writeFileSync(join(root, '.well-known', 'security.txt'), 'Contact: us')
  writeFileSync(join(root, 'assets', 'main-1a2b.js'), 'let a = 1')
  writeFileSync(join(root, 'main-1a2b.js'), 'let a = 1')
})

afterAll(() => rmSync(folder, { recursive: true, force: true }))

async function build(options: Partial<ServeAppOptions> = {}) {
  const app = await createApp({ controllers: [Books], logger: false })
  serveApp(app, { root, ...options })
  return app
}

const KEPT = 'public, max-age=31536000, immutable'
const asBrowser = { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } }

describe('serveApp', () => {
  test('gives index.html for every address of a page, and asks for it again', async () => {
    const app = await build()
    for (const path of ['/', '/books/7', '/index.html', '/assetsx', '/apix']) {
      const res = await app.hono.request(path)
      expect(res.status, path).toBe(200)
      expect(res.headers.get('content-type')).toContain('text/html')
      expect(res.headers.get('cache-control')).toBe('no-cache')
      expect(await res.text()).toBe('<title>the app</title>')
    }
  })

  test('serves the files with their types, and keeps the hashed ones', async () => {
    const app = await build()
    const script = await app.hono.request('/assets/main-1a2b.js')
    expect(script.headers.get('content-type')).toContain('text/javascript')
    expect(script.headers.get('cache-control')).toBe(KEPT)
    expect(await script.text()).toBe('let a = 1')

    const icon = await app.hono.request('/favicon.svg')
    expect(icon.headers.get('content-type')).toContain('image/svg+xml')
    expect(icon.headers.get('cache-control')).toBe('no-cache')

    const known = await app.hono.request('/.well-known/security.txt')
    expect(await known.text()).toBe('Contact: us')
  })

  test('takes a pattern for a build whose hashed files are beside index.html', async () => {
    const app = await build({ assets: /^\/[^/]+\.(?:js|css)$/ })
    expect((await app.hono.request('/main-1a2b.js')).headers.get('cache-control')).toBe(KEPT)
    expect((await app.hono.request('/gone-9z.js', asBrowser)).status).toBe(404)
    expect((await app.hono.request('/books')).status).toBe(200)
  })

  test('answers 404 for a missing file, and a page for an address with a dot that a browser opens', async () => {
    const app = await build()
    expect((await app.hono.request('/assets/gone.js', asBrowser)).status).toBe(404)
    expect((await app.hono.request('/robots.txt')).status).toBe(404)
    expect((await app.hono.request('/people/john.doe', asBrowser)).status).toBe(200)
  })

  test('leaves the API to its routes, with a 404 for what has none', async () => {
    const app = await build()
    expect(await (await app.hono.request('/api/books')).json()).toEqual(['Dune'])
    for (const path of ['/api', '/api/nothing', '/api/books/7/x']) {
      const res = await app.hono.request(path, asBrowser)
      expect(res.status, path).toBe(404)
      expect(res.headers.get('content-type')).toBe('application/problem+json')
    }
    expect((await app.hono.request('/books', { method: 'POST' })).status).toBe(404)
  })

  test('takes several paths for the API', async () => {
    const app = await build({ api: ['/api/', '/files'] })
    expect((await app.hono.request('/files/1', asBrowser)).status).toBe(404)
    expect((await app.hono.request('/api/x')).status).toBe(404)
  })

  test('gives no dotfile and nothing from outside its folder', async () => {
    const app = await build()
    const paths = [
      '/.env',
      '/%2eenv',
      '/../secret.txt',
      '/%2e%2e/secret.txt',
      '/..%2fsecret.txt',
      '/assets/..%2f..%2fsecret.txt',
      '/assets%5c..%5c..%5csecret.txt',
      '//secret.txt',
      '/assets/%00.js',
    ]
    for (const path of paths) {
      const res = await app.hono.request(path, asBrowser)
      expect(await res.text(), path).not.toContain('KEEP-OUT')
    }
  })

  test('gives no dotfile by the short name that Windows has for it', async (context) => {
    mkdirSync(join(root, '.git'), { recursive: true })
    writeFileSync(join(root, '.git', 'config'), 'KEEP-OUT')
    if (!existsSync(join(root, 'ENV~1'))) context.skip('this volume makes no 8.3 names')
    const app = await build()
    for (const path of ['/ENV~1', '/env~1', '/ENV~1::$DATA', '/GIT~1/config']) {
      const res = await app.hono.request(path)
      expect(res.status, path).toBe(404)
      expect(await res.text(), path).not.toContain('KEEP-OUT')
    }
  })

  test('follows no link out of its folder, or to a dotfile', async (context) => {
    const outside = join(folder, 'outside')
    mkdirSync(outside, { recursive: true })
    mkdirSync(join(root, '.hidden'), { recursive: true })
    writeFileSync(join(outside, 'key.txt'), 'KEEP-OUT')
    writeFileSync(join(outside, 'index.html'), 'KEEP-OUT')
    writeFileSync(join(root, '.hidden', 'key.txt'), 'KEEP-OUT')
    try {
      // A junction needs no rights on Windows; elsewhere the type is ignored.
      symlinkSync(outside, join(root, 'out'), 'junction')
      symlinkSync(join(root, '.hidden'), join(root, 'shown'), 'junction')
      symlinkSync(join(root, 'assets'), join(root, 'linked'), 'junction')
    } catch (error) {
      context.skip(`no links here: ${String(error)}`)
    }
    const app = await build()
    for (const path of ['/out/key.txt', '/out', '/out/', '/shown/key.txt']) {
      const res = await app.hono.request(path, asBrowser)
      expect(res.status, path).toBe(404)
      expect(await res.text(), path).not.toContain('KEEP-OUT')
    }
    expect((await app.hono.request('/linked/main-1a2b.js')).status).toBe(200)
  })

  test('works when its folder is itself a link', async (context) => {
    const current = join(folder, 'current')
    try {
      symlinkSync(root, current, 'junction')
    } catch (error) {
      context.skip(`no links here: ${String(error)}`)
    }
    const app = await build({ root: current })
    expect((await app.hono.request('/assets/main-1a2b.js')).status).toBe(200)
  })

  test('has the HEAD and the ranges of serveStatic', async () => {
    const app = await build()
    const head = await app.hono.request('/assets/main-1a2b.js', { method: 'HEAD' })
    expect(head.headers.get('content-length')).toBe('9')
    expect(head.headers.get('cache-control')).toBe(KEPT)
    expect(await head.text()).toBe('')

    const part = await app.hono.request('/assets/main-1a2b.js', { headers: { range: 'bytes=0-2' } })
    expect(part.status).toBe(206)
    expect(await part.text()).toBe('let')
  })

  test('lets the application decide for some paths first', async () => {
    const app = await createApp({ controllers: [Books], logger: false })
    app.hono.get('/admin/*', async (c, next) => {
      const who = c.req.header('x-who')
      c.header('set-cookie', 'session=new', { append: true })
      if (!who) return c.redirect('/sign-in', 303)
      await next()
      c.header('cache-control', 'private, no-store')
      if (who !== 'admin') c.res = new Response(c.res.body, { status: 403, headers: c.res.headers })
    })
    serveApp(app, { root: pathToFileURL(root) })

    const guest = await app.hono.request('/admin/books')
    expect(guest.status).toBe(303)
    expect(guest.headers.get('set-cookie')).toBe('session=new')

    for (const method of ['GET', 'HEAD']) {
      const other = await app.hono.request('/admin', { method, headers: { 'x-who': 'other' } })
      expect(other.status).toBe(403)
      expect(other.headers.get('cache-control')).toBe('private, no-store')
      expect(other.headers.get('set-cookie')).toBe('session=new')
      expect(await other.text()).toBe(method === 'HEAD' ? '' : '<title>the app</title>')
    }
    const admin = await app.hono.request('/admin', { headers: { 'x-who': 'admin' } })
    expect(admin.status).toBe(200)
    expect(admin.headers.get('cache-control')).toBe('private, no-store')
  })

  test('works over a real connection', async () => {
    const app = await build()
    const listening = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
    const { port } = listening
    try {
      const at = `http://127.0.0.1:${port}`
      expect(await (await fetch(`${at}/assets/main-1a2b.js`)).text()).toBe('let a = 1')
      const head = await fetch(`${at}/books`, { method: 'HEAD' })
      expect(head.headers.get('content-length')).toBe('22')
    } finally {
      await listening.close()
    }
  })

  test('fails at boot when there is no build, or a path is not one', async () => {
    const app = await createApp({ controllers: [Books], logger: false })
    expect(() => serveApp(app, { root: join(folder, 'nothing') })).toThrow('no index.html')
    expect(() => serveApp(app, { root, api: 'api' })).toThrow("not 'api'")
    expect(() => serveApp(app, { root, assets: '/' })).toThrow('for `assets`')
  })
})
