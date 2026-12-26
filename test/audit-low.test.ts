// M21 and the low findings of the audit of 0.41.0.
import { createHmac } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { betterAuthPlugin } from '../src/better-auth/index.js'
import { braceml } from '../src/braceml/index.js'
import { Container } from '../src/di/container.js'
import { bare, forLog } from '../src/error-for-log.js'
import {
  ConsoleLogger,
  Controller,
  createApp,
  Get,
  Injectable,
  inject,
  Post,
  Scope,
  Token,
  UseGuards,
} from '../src/index.js'
import { Mailer } from '../src/mail/index.js'
import { openapi } from '../src/openapi/index.js'
import { UnrecoverableJobError } from '../src/queue/index.js'
import { decorators } from '../src/vite/index.js'
import { webhookSignature } from '../src/webhooks/index.js'
import { runInside } from '../src/work.js'

afterEach(() => vi.restoreAllMocks())

function logged(fields: Record<string, unknown>, message = 'x'): string {
  const out = vi.spyOn(console, 'log').mockImplementation(() => {})
  new ConsoleLogger().info(message, fields)
  const line = String(out.mock.calls.at(-1)?.[0])
  out.mockRestore()
  return line
}

describe('the logger', () => {
  test.each(['smtpPass', 'db_pass', 'bearer', 'csrf', 'sshKey'])('redacts %s', (name) => {
    expect(logged({ [name]: 'S3CRET' })).not.toContain('S3CRET')
  })

  test('keeps names that only look alike', () => {
    for (const name of [
      'passed',
      'bypass',
      'pass',
      'firstPass',
      'auth',
      'author',
      'authMethod',
      'passCount',
      'compass',
    ]) {
      expect(logged({ [name]: 'shown' })).toContain('shown')
    }
  })

  test('takes the password out of a URL, in a field and in the message', () => {
    const line = logged({ url: 'redis://app:S3CRET@cache:6379/0' }, 'no postgres://u:S3CRET@db/x')
    expect(line).not.toContain('S3CRET')
    expect(line).toContain('cache:6379')
    expect(logged({ url: 'https://example.com/a@b' })).toContain('https://example.com/a@b')
  })

  test('finds a password that was not encoded, or goes over the cut, and leaves a port', () => {
    for (const url of ['pg://u:p@SEC@h/db', 'pg://u:p#SEC@h/db', 'pg://u:p/SEC@h/db', 'redis://:SEC@h']) {
      expect(logged({ input: `to ${url} now` }, url)).not.toContain('SEC')
    }
    expect(logged({ at: 'http://h:8080/users/@me and http://h:80' })).toContain(
      'http://h:8080/users/@me and http://h:80',
    )
    for (const times of [1, 100, 2_000]) {
      const url = `a://u:p@${'SEC'.repeat(times)}@host`
      expect(logged({ long: `${'x'.repeat(9_985)} ${url}` })).not.toContain('SEC')
      expect(logged({ url })).toContain('a://[redacted]@host')
    }
    expect(
      logged({ at: 'http://[::1]:5173/@vite/client m://h1:27017,h2:1/?x=a@b a://u:p@h1,b://u:p@h2' }),
    ).toContain('http://[::1]:5173/@vite/client m://h1:27017,h2:1/?x=a@b a://[redacted]@h1,b://[redacted]@h2')
    expect(logged({ long: 'pg://u:pw@h '.repeat(900) })).not.toContain('pw')
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    new ConsoleLogger({ redact: false }).info('pg://u:SEC@h')
    expect(String(out.mock.calls[0])).toContain('SEC')
    out.mockClear()
    const began = performance.now()
    logged({ long: Array.from({ length: 20 }, () => `${'://a:'.repeat(2_200)} @`) })
    expect(performance.now() - began).toBeLessThan(1_000)
  })

  test('keeps a rate and a name that only ends like one', () => {
    expect(logged({ dbPassRate: 0.5, emailPass: 'season', dbPass: 'SEC' })).toMatch(
      /"dbPassRate":0.5,"emailPass":"season","dbPass":"\[redacted\]"/,
    )
  })

  test('redacts in rawHeaders', () => {
    const line = logged({ rawHeaders: ['Host', 'a', 'Authorization', 'Bearer S3CRET'] })
    expect(line).not.toContain('S3CRET')
    expect(line).toContain('Host')
  })

  test('keeps a field named __proto__', () => {
    expect(logged(JSON.parse('{"__proto__":"kept"}'))).toContain('kept')
  })
})

describe('errors for the log', () => {
  const pg = (message: string) => Object.assign(new Error(message), { severity: 'ERROR', code: '22P02' })

  test('PostgreSQL does not quote the value', () => {
    for (const message of [
      'invalid input syntax for type uuid: "S3CRET"',
      'invalid input value for enum mood: "S3CRET"',
      'invalid input syntax for type timestamp with time zone: "S3CRET"',
      'invalid input syntax for type json: "S3CRET"',
      'invalid input value for enum "userRole": "S3CRET"',
      'invalid input value for enum shop."Role": "a "S3CRET" b"',
      'value "S3CRET" is out of range for type integer',
      'date/time field value out of range: "S3CRET"',
      'malformed array literal: "S3CRET"',
    ]) {
      const clean = forLog(pg(message)) as unknown as Error
      expect(clean.message).not.toContain('S3CRET')
      expect(String(clean.stack)).not.toContain('S3CRET')
      expect((bare(pg(message)) as unknown as Error).message).not.toContain('S3CRET')
    }
  })

  test('a value that repeats what is looked for takes no time', () => {
    const began = performance.now()
    for (const words of [
      'invalid input syntax for ',
      "Duplicate entry '",
      'value "',
      'malformed x literal: ',
    ]) {
      forLog(pg(`invalid input value for enum "Role": "${words.repeat(1_000_000 / words.length)}"`))
      forLog(new Error(words.repeat(1_000_000 / words.length)))
    }
    expect(performance.now() - began).toBeLessThan(2_000)
  })

  test('bare() is bounded', () => {
    const many = new AggregateError([], 'many')
    for (let n = 0; n < 10; n++) many.errors.push(many)
    const copy = bare(many) as unknown as AggregateError
    // One copy of each error, however often it is named: a hundred would be 100^5 of them.
    expect(copy.errors[0]).toBe(copy)
  })

  test('bare() does not throw', () => {
    const broken = new Error('x')
    Object.defineProperty(broken, 'cause', {
      get() {
        throw new Error('no')
      },
    })
    expect(() => bare(broken)).not.toThrow()
  })

  test('a list in itself does not lose the error', () => {
    const list: unknown[] = [pg('a')]
    list.push(list)
    const error = Object.assign(new Error('outer'), { list, detail: 'kept' })
    const clean = forLog(error) as unknown as Error
    expect(clean.message).toBe('outer')
    expect(logged({ error: clean })).toContain('outer')
  })
})

describe('braceml', () => {
  test('an error view that is undefined is none', async () => {
    const views = mkdtempSync(join(tmpdir(), 'hino-'))
    writeFileSync(join(views, 'e.braceml'), 'p| oops')
    const app = await createApp({
      logger: false,
      plugins: [braceml({ views, errorViews: { 404: undefined as unknown as string, default: 'e' } })],
    })
    await app.close()
  })
})

describe('the container', () => {
  test('a circle of useExisting is named', () => {
    const a = new Token<string>('A')
    const b = new Token<string>('B')
    const container = new Container()
    container.register({ provide: a, useExisting: b }).register({ provide: b, useExisting: a })
    expect(() => container.resolve(a)).toThrow(/circular dependency: Token\(A\) -> Token\(B\) -> Token\(A\)/)
  })

  test('an alias has the scope of what it stands for', () => {
    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {}
    const alias = new Token<PerRequest>('Alias')
    const container = new Container()
    container.register(PerRequest).register({ provide: alias, useExisting: PerRequest })
    expect(container.scopeOf(alias)).toBe(Scope.REQUEST)
  })

  test('an async factory injected too early leaves no unhandled rejection', async () => {
    const token = new Token<string>('Slow')
    const seen: unknown[] = []
    const listener = (reason: unknown) => seen.push(reason)
    process.on('unhandledRejection', listener)
    const container = new Container()
    container.register({ provide: token, useFactory: async () => Promise.reject(new Error('late')) })
    expect(() => container.resolve(token)).toThrow(/before it finished/)
    await new Promise((done) => setTimeout(done, 20))
    process.off('unhandledRejection', listener)
    expect(seen).toEqual([])
  })

  test('a multi provider that was refused leaves no entry', () => {
    const token = new Token<string>('Many')
    const container = new Container()
    expect(() =>
      container.register({ provide: token, multi: true, scope: Scope.REQUEST, useFactory: async () => 'x' }),
    ).toThrow()
    expect(container.resolveAll(token)).toEqual([])
  })
})

describe('openapi', () => {
  const schema = (json: unknown) =>
    ({
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value: unknown) => ({ value }),
        jsonSchema: { input: () => structuredClone(json), output: () => structuredClone(json) },
      },
    }) as never
  const document = async (controller: new () => object) => {
    const app = await createApp({
      logger: false,
      controllers: [controller],
      plugins: [openapi({ info: { title: 't', version: '1' } })],
    })
    const response = await app.request('/openapi.json')
    expect(response.status).toBe(200)
    return (await response.json()) as any
  }

  test('a form field that is its own list', async () => {
    const json = {
      type: 'object',
      properties: { tree: { $ref: '#/$defs/Tree' } },
      $defs: { Tree: { type: 'array', items: { $ref: '#/$defs/Tree' } } },
    }
    @Controller('a')
    class A {
      @Post('', { body: schema(json) })
      add() {}
    }
    await document(A)
  })

  test('two definitions with the same text that point at different ones', async () => {
    const of = (type: string) => ({
      type: 'object',
      properties: { x: { $ref: '#/$defs/Outer' } },
      $defs: {
        Outer: { type: 'object', properties: { inner: { $ref: '#/$defs/Inner' } } },
        Inner: { type },
      },
    })
    @Controller('a')
    class A {
      @Post('one', { body: schema(of('string')) })
      one() {}
      @Post('two', { body: schema(of('number')) })
      two() {}
    }
    const { components, paths } = await document(A)
    for (const [path, type] of [
      ['/a/one', 'string'],
      ['/a/two', 'number'],
    ] as const) {
      const ref = paths[path].post.requestBody.content['application/json'].schema.properties.x.$ref
      const outer = components.schemas[ref.split('/').at(-1)]
      expect(components.schemas[outer.properties.inner.$ref.split('/').at(-1)]).toEqual({ type })
    }
  })
})

describe('the Vite plugin', () => {
  const source = '@dec class A {}\n'

  test('an include with the flag g', async () => {
    const plugin = decorators({ include: /\.ts$/g })
    expect(await plugin.transform(source, '/x/a.ts')).toBeDefined()
    expect(await plugin.transform(source, '/x/b.ts')).toBeDefined()
  })

  test('leaves JSX to Vite, which knows the runtime of the project', async () => {
    const out = await decorators().transform('@dec class A { v() { return <p>x</p> } }', '/x/a.tsx')
    expect(out?.code).toContain('<p>x</p>')
    expect(out?.code).not.toContain('React.createElement')
  })

  test.each([
    ['/** @jsx h */', 'h("p"'],
    ['/** @jsxRuntime classic */', 'React.createElement("p"'],
    ['/** @jsxImportSource hono/jsx */', 'from "hono/jsx/jsx-runtime"'],
  ])('compiles JSX where a comment says how: %s', async (comment, expected) => {
    const out = await decorators().transform(`${comment}\nexport const v = <p>x</p>`, '/x/a.tsx')
    expect(out?.code).toContain(expected)
  })
})

describe('request scopes', () => {
  test('end after an error, a refusal and a bad body', async () => {
    let ended = 0
    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {
      onRequestEnd() {
        ended++
      }
    }
    @Injectable({ scope: Scope.REQUEST })
    @Controller('a')
    class A {
      per = inject(PerRequest)
      @Get('boom')
      boom() {
        throw new Error('boom')
      }
      @Post('body', { body: z.object({ n: z.number() }) })
      body() {}
    }
    const app = await createApp({ logger: false, controllers: [A] })
    await app.request('/a/boom')
    await app.request('/a/body', {
      method: 'POST',
      body: '{}',
      headers: { 'content-type': 'application/json' },
    })
    await app.request('/nothing')
    expect(ended).toBe(1)
  })
})

describe('smaller things', () => {
  test('a signature header that a proxy joined with a comma', async () => {
    const secret = `whsec_${Buffer.from('k'.repeat(32)).toString('base64')}`
    @Controller('hook')
    class Hook {
      @Post()
      @UseGuards(webhookSignature({ secret }))
      take() {
        return 'ok'
      }
    }
    const app = await createApp({ logger: false, controllers: [Hook] })
    const time = String(Math.floor(Date.now() / 1000))
    const good = createHmac('sha256', Buffer.from('k'.repeat(32)))
      .update(`i.${time}.{}`)
      .digest('base64')
    const response = await app.request('/hook', {
      method: 'POST',
      body: '{}',
      headers: {
        'webhook-id': 'i',
        'webhook-timestamp': time,
        'webhook-signature': `v1,${good}, v1,AAAA`,
      },
    })
    expect(response.status).toBe(201)
  })

  test('a mail job that is no object is not tried again', async () => {
    for (const job of [null, 'x', 5]) {
      await expect(Mailer.prototype._consume.call({}, job as never, {} as never)).rejects.toThrow(
        UnrecoverableJobError,
      )
    }
  })

  test('run() that is called three times is logged once', async () => {
    const error = vi.fn()
    await runInside(
      'x',
      { error } as never,
      async (once: () => Promise<number>) => {
        await once()
        await once().catch(() => {})
        await once().catch(() => {})
      },
      async () => 1,
    )
    expect(error).toHaveBeenCalledTimes(1)
  })

  test('better-auth gets the other methods', async () => {
    const seen: string[] = []
    const auth = {
      handler: async (request: Request) => {
        seen.push(request.method)
        return new Response('ok')
      },
      api: {},
      options: {},
      $context: Promise.resolve({ options: {}, isTrustedOrigin: () => false }),
    }
    const app = await createApp({ logger: false, plugins: [betterAuthPlugin({ auth: () => auth as never })] })
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      expect((await app.request('/api/auth/scim/v2/Users/1', { method })).status).toBe(200)
    }
    expect(seen).toEqual(['PUT', 'PATCH', 'DELETE'])
  })
})
