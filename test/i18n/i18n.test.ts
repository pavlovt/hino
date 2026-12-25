import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { braceml } from '../../src/braceml/index.js'
import { defineMessages, i18n } from '../../src/i18n/index.js'
import { Idempotent, idempotency } from '../../src/idempotency/index.js'
import { Controller, createApp, Get, type Input, inject, Post, Render, Sse } from '../../src/index.js'
import { Mailer, mail, memoryMail } from '../../src/mail/index.js'
import { Consume, createQueue, memoryQueue, Queues, queues } from '../../src/queue/index.js'

const en = {
  hello: 'Hello, {name}',
  items: { one: '{count} item', other: '{count} items' },
  taken: 'That name is taken',
  sum: 'Sum: {amount}',
} as const
const messages = defineMessages('en', en, {
  de: {
    hello: 'Hallo, {name}',
    items: { one: '{count} Artikel', other: '{count} Artikel' },
    taken: 'Dieser Name ist vergeben',
    sum: 'Summe: {amount}',
  },
  'zh-Hant': {
    hello: '{name}，你好',
    items: { other: '{count} 件' },
    taken: '名稱已被使用',
    sum: '{amount}',
  },
})

const Greet = createQueue<{ language: string }>('greet')
const inJob: string[] = []
const Body = z.object({
  name: z.string(),
  nick: z
    .string()
    .refine(() => false, 'taken')
    .optional(),
})

@Controller('/')
class Greetings {
  @Get('/hello')
  hello() {
    const { t, language } = messages.current()
    return { language, text: t('hello', { name: 'Ann' }), items: t('items', { count: 1234 }) }
  }

  @Get('/plain')
  plain() {
    return 'no language read'
  }

  @Post('/people', { body: Body })
  add({ body }: Input<{ body: typeof Body }>) {
    return body
  }

  @Post('/later')
  async later() {
    await this.queues.add(Greet, { language: 'de' })
    return 'ok'
  }

  private queues = inject(Queues)

  @Consume(Greet)
  greet() {
    try {
      messages.current()
      inJob.push('a request')
    } catch (error) {
      inJob.push((error as Error).message)
    }
  }
}

const adapter = memoryQueue()
const app = await createApp({
  logger: false,
  controllers: [Greetings],
  plugins: [queues({ adapter }), i18n(messages, { zodLocales: { de: z.locales.de() } })],
})
afterAll(() => app.close())

const get = (path: string, language?: string) =>
  app.request(path, language === undefined ? {} : { headers: { 'accept-language': language } })
const post = (body: unknown, language: string) =>
  app.request('/people', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept-language': language },
    body: JSON.stringify(body),
  })

describe('the language of a request', () => {
  it.each([
    ['de-AT', 'de'],
    ['DE', 'de'],
    ['fr, zh-Hant;q=0.5, de;q=0.9', 'de'],
    ['zh-hant-TW', 'zh-Hant'],
    ['de;q=0, fr', 'en'],
    ['*', 'en'],
    ['', 'en'],
    ['__proto__, constructor, toString', 'en'],
    ['de;q=abc', 'de'],
    [',,;;=;q=,"', 'en'],
    [`${'fr,'.repeat(5000)}de`, 'de'],
    ['x'.repeat(100_000), 'en'],
  ])('%#: is taken from Accept-Language', async (header, language) => {
    const response = await get('/hello', header)
    expect(((await response.json()) as any).language).toBe(language)
    expect(response.headers.get('content-language')).toBe(language)
    expect(response.headers.get('vary')).toBe('Accept-Language')
  })

  it('formats and picks the plural form of that language', async () => {
    expect(await (await get('/hello', 'de')).json()).toMatchObject({
      text: 'Hallo, Ann',
      items: '1.234 Artikel',
    })
    expect(await (await get('/hello')).json()).toMatchObject({ items: '1,234 items' })
  })

  it('is not named by an answer that does not depend on it', async () => {
    const response = await get('/plain', 'de')
    expect(response.headers.get('vary')).toBeNull()
    expect(response.headers.get('content-language')).toBeNull()
  })

  it('does not leak into a job that the request added', async () => {
    await app.request('/later', { method: 'POST', headers: { 'accept-language': 'de' } })
    await adapter.idle()
    expect(inJob).toEqual([expect.stringContaining('there is no request here')])
  })

  it('stays with its own request when two run at once', async () => {
    const [a, b] = await Promise.all([get('/hello', 'de'), get('/hello', 'zh-Hant')])
    expect([a.headers.get('content-language'), b.headers.get('content-language')]).toEqual(['de', 'zh-Hant'])
  })
})

describe('validation messages', () => {
  it("are zod's own in the caller's language, and a key of the app's is translated", async () => {
    const response = await post({ name: 5, nick: 'x' }, 'de')
    expect(response.status).toBe(400)
    expect(response.headers.get('content-language')).toBe('de')
    expect(response.headers.get('vary')).toBe('Accept-Language')
    const { errors } = (await response.json()) as any
    expect(errors[0].message).toMatch(/Ungültige Eingabe/)
    expect(errors[1].message).toBe('Dieser Name ist vergeben')
  })

  it('stay in English without a zod locale, but for keys', async () => {
    const { errors } = (await (await post({ name: 5, nick: 'x' }, 'zh-Hant')).json()) as any
    expect(errors[0].message).toMatch(/^Invalid input/)
    expect(errors[1].message).toBe('名稱已被使用')
  })

  it('are validated as before when they pass', async () => {
    expect(await (await post({ name: 'Ann' }, 'de')).json()).toEqual({ name: 'Ann' })
  })

  it('of another schema library keep their text, but for keys', async () => {
    const schema = {
      '~standard': {
        version: 1 as const,
        vendor: 'other',
        validate: () => ({
          issues: [
            { message: 'taken' },
            { message: 'items' },
            { message: 'constructor' },
            { message: 'hello' },
          ],
        }),
      },
    }
    @Controller('/other')
    class Other {
      @Post('/', { body: schema })
      add() {}
    }
    const other = await createApp({ logger: false, controllers: [Other], plugins: [i18n(messages)] })
    const response = await other.request('/other', { method: 'POST', headers: { 'accept-language': 'de' } })
    const { errors } = (await response.json()) as any
    // A key with parameters or plural forms stays: there is nothing to fill it with.
    expect(errors.map((e: any) => e.message)).toEqual([
      'Dieser Name ist vergeben',
      'items',
      'constructor',
      'hello',
    ])
    await other.close()
  })
})

describe('messages', () => {
  const de = messages.translator('de-CH')

  it('are had for a language that is named, and for one there is not from the source', () => {
    expect(de.language).toBe('de')
    expect(messages.translator('xx').t('hello', { name: 'A' })).toBe('Hello, A')
    expect(messages.translator('__proto__').language).toBe('en')
  })

  it('put a value in once, as it is', () => {
    expect(de.t('hello', { name: '{name} $& <b>' })).toBe('Hallo, {name} $& <b>')
  })

  it('format numbers and dates, the latter in UTC', () => {
    expect(de.number(0.5, { style: 'percent' })).toMatch(/^50\s%$/)
    expect(de.date(new Date('2026-12-31T23:30:00Z'), { dateStyle: 'medium' })).toBe('31.12.2026')
    expect(de.t('sum', { amount: 1.5 })).toBe('Summe: 1,5')
  })

  it('throw for what the types would not let through', () => {
    const any = de as any
    expect(() => any.t('constructor')).toThrow('there is no message')
    expect(() => any.t('hello')).toThrow('as name')
    expect(() => any.t('hello', { name: {} })).toThrow('as name')
    expect(() => any.t('items', { count: '1' })).toThrow('as count')
    expect(() => messages.current()).toThrow('there is no request here')
  })

  const source = { a: 'A {x}', n: { other: '{count}' } } as const
  it.each([
    [{ n: { other: '' } }, 'a is missing'],
    [{ a: '', n: { other: '' }, b: '' }, 'b is not in the source'],
    [{ a: '{y}', n: { other: '' } }, 'has {y}'],
    [{ a: '', n: '' }, 'plural forms'],
    [{ a: '', n: { one: '' } }, "needs the plural form 'other'"],
    [{ a: '', n: { few: '', other: '' } }, "a form 'few'"],
  ])('are refused at once when %# is wrong', (de, what) => {
    expect(() => defineMessages('en', source, { de: de as never })).toThrow(what)
  })

  it('refuse a language that is none, and a locale without messages', () => {
    expect(() => defineMessages('not a tag', source, {})).toThrow()
    expect(() => i18n(messages, { zodLocales: { fr: z.locales.fr() } as never })).toThrow('no messages')
  })
})

describe('where there is no request', () => {
  it('a job and its mail speak the language of the payload', async () => {
    const transport = memoryMail()
    const jobs = memoryQueue()
    const made = await createApp({
      logger: false,
      plugins: [queues({ adapter: jobs }), mail({ transport, from: 'a@shop.example' })],
    })
    await made.get(Mailer).send({
      to: 'ann@example.com',
      subject: messages.translator('de').t('taken'),
      text: 'x',
    })
    await jobs.idle()
    expect(transport.sent[0]!.subject).toBe('Dieser Name ist vergeben')
    await made.close()
  })
})

describe('a view', () => {
  it('escapes a translated text', async () => {
    @Controller('/page')
    class Page {
      @Get('/')
      @Render('page')
      page() {
        return { text: messages.current().t('hello', { name: '<script>alert(1)</script>' }) }
      }
    }
    const made = await createApp({
      logger: false,
      controllers: [Page],
      plugins: [i18n(messages), braceml({ views: fileURLToPath(new URL('./views', import.meta.url)) })],
    })
    const html = await (await made.request('/page', { headers: { 'accept-language': 'de' } })).text()
    expect(html).toContain('Hallo, &lt;script')
    expect(html).not.toContain('<script>')
    await made.close()
  })
})

describe('a stream', () => {
  it('can read the language inside its generator', async () => {
    @Controller('/stream')
    class Stream {
      @Get('/')
      @Sse()
      async *events() {
        yield messages.current().language
        await Promise.resolve()
        yield messages.current().language
      }
    }
    const made = await createApp({ logger: false, controllers: [Stream], plugins: [i18n(messages)] })
    const response = await made.request('/stream', { headers: { 'accept-language': 'de' } })
    const text = await response.text()
    expect(response.headers.get('vary')).toBe('Accept-Language')
    expect(text.match(/data: .*/g)).toEqual(['data: "de"', 'data: "de"'])
    await made.close()
  })
})

describe('a route with a schema', () => {
  const Checked = z.object({ name: z.string().refine(async (name) => name !== 'admin', 'taken') })
  let runs = 0

  @Controller('/checked')
  class Routes {
    @Post('/', { body: Checked })
    add({ body }: Input<{ body: typeof Checked }>) {
      return body
    }

    @Post('/once', { body: z.object({ name: z.string() }) })
    @Idempotent()
    once() {
      runs++
      return { text: messages.current().t('taken') }
    }
  }

  const made = () =>
    createApp({
      logger: false,
      controllers: [Routes],
      plugins: [idempotency({ caller: () => 'ann' }), i18n(messages, { zodLocales: { de: z.locales.de() } })],
    })
  const send = (app: Awaited<ReturnType<typeof made>>, path: string, body: unknown, key = 'k1') =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept-language': 'de', 'idempotency-key': key },
      body: JSON.stringify(body),
    })

  it('reads no language for a valid request, also with an asynchronous check', async () => {
    const app = await made()
    const good = await send(app, '/checked', { name: 'Ann' })
    expect(good.status).toBe(201)
    expect(good.headers.get('vary')).toBeNull()
    expect(good.headers.get('content-language')).toBeNull()
    const bad = await send(app, '/checked', { name: 5 })
    expect(((await bad.json()) as any).errors[0].message).toMatch(/Ungültige Eingabe/)
    const taken = await send(app, '/checked', { name: 'admin' })
    expect(((await taken.json()) as any).errors[0].message).toBe('Dieser Name ist vergeben')
    expect(taken.headers.get('content-language')).toBe('de')
    await app.close()
  })

  it('repeats an idempotent answer with the headers of the first', async () => {
    const app = await made()
    const first = await send(app, '/checked/once', { name: 'a' })
    const again = await send(app, '/checked/once', { name: 'a' })
    expect(runs).toBe(1)
    for (const response of [first, again]) {
      expect(response.headers.get('vary')).toBe('Accept-Language')
      expect(response.headers.get('content-language')).toBe('de')
    }
    await app.close()
  })
})
