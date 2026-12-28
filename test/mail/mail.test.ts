import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, Injectable, inject } from '../../src/index.js'
import { MailError, Mailer, type MailTransport, mail, memoryMail } from '../../src/mail/index.js'
import { prepare } from '../../src/mail/message.js'
import { smtp } from '../../src/mail/smtp.js'
import { memoryQueue, queues } from '../../src/queue/index.js'
import { memoryStorage, Storage, storage } from '../../src/storage/index.js'
import { runTask } from '../../src/tasks/index.js'
import { smtpServer } from './smtp-server.js'

const from = 'shop@shop.example'
const hello = { to: 'ann@example.com', subject: 'Hi', text: 'Hello' }
const closing: Array<() => unknown> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
})

async function server(reply?: (command: string) => string | undefined) {
  const smtpd = await smtpServer(reply)
  closing.push(smtpd.close)
  return smtpd
}

async function app(transport: MailTransport, adapter = memoryQueue(), logger = silent()) {
  const made = await createApp({
    logger,
    plugins: [mail({ transport, from }), queues({ adapter }), storage({ adapter: memoryStorage() })],
  })
  closing.push(() => made.close())
  return { app: made, mailer: made.get(Mailer), adapter, logger }
}

const silent = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() })
const local = (port: number) => smtp({ url: `smtp://127.0.0.1:${port}`, plaintext: true })

describe('a mail that is queued', () => {
  it('is sent by the consumer, with the default sender and a Message-ID of its domain', async () => {
    const transport = memoryMail()
    const { mailer, adapter } = await app(transport)
    const { messageId } = await mailer.send(hello)
    await adapter.idle()
    expect(messageId).toMatch(/^<[0-9a-f-]{36}@shop\.example>$/)
    expect(transport.sent).toEqual([
      { messageId, from: { address: from }, to: [{ address: hello.to }], subject: 'Hi', text: 'Hello' },
    ])
  })

  it('keeps one Message-ID over its tries', async () => {
    const ids: string[] = []
    const transport: MailTransport = {
      async send({ messageId }) {
        ids.push(messageId)
        if (ids.length < 2) throw new MailError('ECONNECTION')
        return undefined
      },
    }
    const adapter = memoryQueue()
    const add = adapter.add.bind(adapter)
    // Eight tries with half a minute between them are the job's: here they follow at once.
    let stored: unknown
    adapter.add = (queue, payload, options) => {
      stored = options
      return add(queue, payload, { ...options, backoff: 0 })
    }
    const { mailer } = await app(transport, adapter)
    await mailer.send(hello)
    await adapter.idle()
    expect(stored).toMatchObject({ attempts: 8, backoff: 30_000 })
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  })

  it('is not tried again when the server refuses the recipient, and no log names it', async () => {
    const smtpd = await server((command) =>
      command.startsWith('RCPT') ? '550 no such user ann@example.com' : undefined,
    )
    const { mailer, adapter, logger } = await app(local(smtpd.port))
    await mailer.send({ ...hello, subject: 'Secret subject', text: 'Secret text' })
    await adapter.idle()
    expect(adapter.failed).toHaveLength(1)
    expect(adapter.failed[0]!.attempt).toBe(1)
    const logged = logger.error.mock.calls
    expect(logged).toHaveLength(1)
    const error = (logged[0] as any)[1].error as Error
    const all = JSON.stringify([logged, error.message, error.stack, String((error.cause as Error).stack)])
    expect(all).toContain('SMTP 550')
    for (const secret of ['ann@', 'Secret', 'no such user']) expect(all).not.toContain(secret)
  })

  it('keeps nothing of what another transport threw', async () => {
    const transport: MailTransport = {
      async send() {
        throw new Error('rejected ann@example.com')
      },
    }
    const { mailer } = await app(transport)
    const error = await mailer.sendNow(hello).catch((thrown: Error) => thrown)
    expect((error as Error).message).toBe('hino: the mail could not be sent (Error).')
  })

  it('takes an attachment by its storage key, and refuses content', async () => {
    const transport = memoryMail()
    const { app: made, mailer, adapter } = await app(transport)
    await made.get(Storage).put('invoices/1', 'the invoice', { contentType: 'text/plain' })
    await expect(
      mailer.send({ ...hello, attachments: [{ filename: 'a.txt', content: 'x' }] }),
    ).rejects.toThrow('by its storage key')
    await mailer.send({ ...hello, attachments: [{ filename: 'a.txt', key: 'invoices/1' }] })
    await adapter.idle()
    const [file] = transport.sent[0]!.attachments!
    expect(file).toMatchObject({ filename: 'a.txt', contentType: 'text/plain' })
    expect(new TextDecoder().decode(file!.content as Uint8Array)).toBe('the invoice')
  })

  it.each([
    ['text/csv; charset=utf-8', 'text/csv; charset=utf-8'],
    ['text/plain; name="spoofed.exe"', 'text/plain'],
    ['multipart/mixed; boundary=x', 'application/octet-stream'],
    ['message/rfc822', 'application/octet-stream'],
    ['no type', 'application/octet-stream'],
  ])('the type of a stored file, %s, is sent as %s', async (stored, sent) => {
    const transport = memoryMail()
    const { app: made, mailer } = await app(transport)
    await made.get(Storage).put('k', 'x', { contentType: stored })
    await mailer.sendNow({ ...hello, attachments: [{ filename: 'a.txt', key: 'k' }] })
    expect(transport.sent[0]!.attachments![0]!.contentType).toBe(sent)
  })

  it('fails for a key that has no file, and for a key without storage()', async () => {
    const { mailer, adapter } = await app(memoryMail())
    await expect(
      mailer.sendNow({ ...hello, attachments: [{ filename: 'a', key: 'none' }] }),
    ).rejects.toMatchObject({ code: 'EATTACHMENT' })
    expect(adapter.failed).toEqual([])
    const bare = await createApp({
      logger: false,
      plugins: [queues(), mail({ transport: memoryMail(), from })],
    })
    closing.push(() => bare.close())
    await expect(
      bare.get(Mailer).send({ ...hello, attachments: [{ filename: 'a', key: 'k' }] }),
    ).rejects.toThrow('storage() plugin')
  })

  it('that was changed in its store is checked again and not sent', async () => {
    const transport = memoryMail()
    const { adapter } = await app(transport)
    await adapter.add(
      'hinojs.mail',
      { ...hello, messageId: '<x>\r\nBcc: eve@example.com', from: { address: from } },
      { attempts: 8, backoff: 0 },
    )
    await adapter.idle()
    expect(transport.sent).toEqual([])
    expect(adapter.failed[0]!.attempt).toBe(1)
  })

  it('goes to the outbox when one is given, and not to the queue', async () => {
    const transport = memoryMail()
    const { mailer, adapter } = await app(transport)
    const add = vi.fn(async () => ({ id: '1' }))
    const { messageId } = await mailer.send(hello, { outbox: { add } })
    await adapter.idle()
    expect(transport.sent).toEqual([])
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'hinojs.mail' }),
      expect.objectContaining({ messageId, subject: 'Hi' }),
    )
  })

  it('needs the queues() plugin', async () => {
    await expect(
      createApp({ logger: false, plugins: [mail({ transport: memoryMail(), from })] }),
    ).rejects.toThrow('Add `queues()` of hinojs/queue to `plugins`')
  })
})

describe('smtp()', () => {
  it('sends over SMTP, several mails over connections that stay open until the app closes', async () => {
    const smtpd = await server()
    const { app: made, mailer } = await app(local(smtpd.port))
    await mailer.sendNow({
      ...hello,
      to: ['ann@example.com', { name: 'Bob "B" <eve@evil.example>,', address: 'bob@example.com' }],
      html: '<b>Hello</b>',
      attachments: [{ filename: 'a.bin', content: new Uint8Array([1, 2, 3]) }],
    })
    await mailer.sendNow({ ...hello, text: 'line\r\n.\r\nMAIL FROM:<eve@evil.example>' })
    expect(smtpd.received).toHaveLength(2)
    // The name is quoted data: it adds no recipient.
    expect(smtpd.received[0]!.to).toEqual(['RCPT TO:<ann@example.com>', 'RCPT TO:<bob@example.com>'])
    expect(smtpd.received[0]!.data).toContain('AQID')
    expect(smtpd.commands.filter((c) => c.startsWith('EHLO'))).toHaveLength(1)
    expect(smtpd.open()).toBe(1)
    await made.close()
    await vi.waitFor(() => expect(smtpd.open()).toBe(0))
  })

  it('gives back who was refused while the others were taken', async () => {
    const smtpd = await server((c) => (c.includes('<bob@') ? '550 no' : undefined))
    const { mailer } = await app(local(smtpd.port))
    const result = await mailer.sendNow({ ...hello, to: ['ann@example.com', 'bob@example.com'] })
    expect(result.rejected).toEqual(['bob@example.com'])
  })

  it('does not send without TLS unless told to, and never a password', async () => {
    const smtpd = await server()
    for (const url of [`smtp://127.0.0.1:${smtpd.port}`, `smtp://u:p@127.0.0.1:${smtpd.port}`]) {
      await expect(smtp({ url }).send(prepare(hello, from) as never)).rejects.toMatchObject({
        name: 'MailError',
        permanent: false,
      })
    }
    expect(smtpd.commands.some((c) => c.startsWith('AUTH') || c.startsWith('MAIL'))).toBe(false)
    expect(() => smtp({ url: 'smtp://u:p@mail.example', plaintext: true })).toThrow('without TLS')
  })

  it('takes no query that would weaken it, and repeats no url in an error', () => {
    for (const url of ['smtp://h?ignoreTLS=true', 'smtp://h/x', 'http://h', 'nonsense', 'smtp://']) {
      expect(() => smtp({ url })).toThrow('hino: smtp()')
    }
    expect(() => smtp({ url: 'smtp://user:hunter2@[bad' })).toThrow(
      /^hino: smtp\(\): the url is not a URL\.$/,
    )
  })

  it('does not stop the boot when the server is down', async () => {
    const smtpd = await smtpServer()
    await smtpd.close()
    const { mailer } = await app(local(smtpd.port))
    await expect(mailer.sendNow(hello)).rejects.toMatchObject({ name: 'MailError', permanent: false })
  })

  it('lets a task end, with its connections closed', async () => {
    const smtpd = await server()
    @Injectable()
    class Notice {
      mailer = inject(Mailer)
    }
    await runTask(
      {
        logger: false,
        providers: [Notice],
        plugins: [queues(), mail({ transport: local(smtpd.port), from })],
      },
      ({ app: task }) => task.get(Notice).mailer.sendNow(hello),
    )
    expect(smtpd.received).toHaveLength(1)
    await vi.waitFor(() => expect(smtpd.open()).toBe(0))
    process.exitCode = 0
  })
})

describe('what a mail is made of', () => {
  const bad: Array<[string, object]> = [
    ['CRLF in an address', { to: 'a@example.com\r\nRCPT TO:<eve@evil.example>' }],
    ['a newline at the end', { to: 'a@example.com\n' }],
    ['two addresses in one string', { to: 'a@example.com, eve@evil.example' }],
    ['a name in the string', { to: 'Ann <a@example.com>' }],
    ['a quoted local part', { to: '"a@b"@example.com' }],
    ['a second @', { to: 'a@evil.example@example.com' }],
    ['no @', { to: 'ann' }],
    ['a route', { to: '@evil.example:a@example.com' }],
    ['a list that is empty', { to: [] }],
    ['a number', { to: 5 }],
    ['CRLF in a name', { to: { name: 'A\r\nBcc: eve@evil.example', address: 'a@example.com' } }],
    ['a line separator in a name', { to: { name: 'A\u2028B', address: 'a@example.com' } }],
    ['CRLF in the subject', { subject: 'Hi\r\nBcc: eve@evil.example' }],
    ['a NUL in the subject', { subject: 'Hi\0' }],
    ['a subject too long', { subject: 'x'.repeat(999) }],
    ['text that names a file', { text: { path: '/etc/passwd' } }],
    ['html that names a URL', { html: { href: 'http://127.0.0.1/' } }],
    ['neither text nor html', { text: undefined }],
    ['an attachment with a path', { attachments: [{ filename: 'p', path: '/etc/passwd' }] }],
    ['an attachment with both', { attachments: [{ filename: 'p', content: 'x', key: 'k' }] }],
    ['CRLF in a filename', { attachments: [{ filename: 'a\r\nb', content: 'x' }] }],
    [
      'CRLF in a content type',
      { attachments: [{ filename: 'a', content: 'x', contentType: 'a/b\r\nX: y' }] },
    ],
    [
      'an attachment that is a multipart',
      { attachments: [{ filename: 'a', content: 'x', contentType: 'multipart/mixed' }] },
    ],
    ['attachments that are not a list', { attachments: 'x' }],
    ['an attachment that is null', { attachments: [null] }],
    ['a bad sender', { from: 'a@b\r\n' }],
    ['a key that no storage takes', { attachments: [{ filename: 'a', key: '../passwd' }] }],
    ['a key that is no string', { attachments: [{ filename: 'a', key: 5 }] }],
  ]
  it.each(bad)('refuses %s, without repeating it', (_, part) => {
    let error: Error | undefined
    try {
      prepare({ ...hello, ...part } as never, from)
    } catch (thrown) {
      error = thrown as Error
    }
    expect(error).toBeInstanceOf(TypeError)
    expect(error!.message).toMatch(/^hino: mail: /)
    expect(error!.message).not.toMatch(/eve|passwd|@example/)
  })

  it('takes what turns the direction of a text out of a filename, and leaves an honest name', async () => {
    const smtpd = await server()
    const honest = 'חשבונית\u200F (1).pdf'
    const mail = prepare(
      {
        ...hello,
        attachments: [
          { filename: 'invoice\u202Efdp.exe', content: 'x' },
          { filename: honest, content: 'x' },
        ],
      },
      from,
    )
    expect(mail.attachments!.map((file) => file.filename)).toEqual(['invoice_fdp.exe', honest])
    await local(smtpd.port).send(mail as never)
    expect(smtpd.received[0]!.data).not.toContain('%E2%80%AE')
    expect(smtpd.received[0]!.data).toContain('invoice_fdp.exe')
  })

  it('leaves no folder in a filename, and gives a name to a file without one', () => {
    const named = (filename: string) =>
      prepare({ ...hello, attachments: [{ filename, content: 'x' }] }, from).attachments![0]!.filename
    expect(named('../../evil.exe')).toBe('.._.._evil.exe')
    expect(named('C:\\temp\\a.pdf')).toBe('C:_temp_a.pdf')
    for (const none of ['', ' ', '.', '..']) expect(named(none), none).toBe('attachment')
    expect(named('.env')).toBe('.env')
  })

  it('takes only what a mail is made of', () => {
    const mail = prepare({ ...hello, headers: { Bcc: 'eve@evil.example' }, raw: 'x' } as never, from)
    expect(Object.keys(mail).sort()).toEqual(['from', 'messageId', 'subject', 'text', 'to'])
  })

  it('takes an internationalised domain, and refuses a bad default sender at once', () => {
    expect(prepare({ ...hello, to: 'ann@bücher.example' }, 'a@bücher.example').messageId).toContain(
      '@localhost>',
    )
    expect(() => mail({ transport: memoryMail(), from: 'nobody' })).toThrow('from')
  })
})

/** A queue whose waits follow at once, and that says what it was asked to add. */
function hurried() {
  const adapter = memoryQueue()
  const add = adapter.add.bind(adapter)
  const asked: Array<{ payload: any; options: any }> = []
  adapter.add = (queue, payload, options) => {
    asked.push({ payload, options })
    return add(queue, payload, { ...options, delay: 0, backoff: 0 })
  }
  return { adapter, asked }
}

const three = ['ann@example.com', 'bob@example.com', 'cal@example.com']

describe('several recipients', () => {
  it('tries those refused for now again, by themselves, with the same mail', async () => {
    let greylisted = true
    const smtpd = await server((command) => {
      if (command.includes('<cal@')) return '550 no such user'
      if (!command.includes('<bob@') || !greylisted) return undefined
      greylisted = false
      return '451 later'
    })
    const { adapter, asked } = hurried()
    const { mailer, logger } = await app(local(smtpd.port), adapter)
    const { messageId } = await mailer.send({ ...hello, to: three })
    await adapter.idle()
    expect(smtpd.received.map((one) => one.to)).toEqual([
      ['RCPT TO:<ann@example.com>'],
      ['RCPT TO:<bob@example.com>'],
    ])
    for (const { data } of smtpd.received) {
      expect(data).toContain(`Message-ID: ${messageId}`)
      expect(data).toContain('To: ann@example.com, bob@example.com, cal@example.com')
    }
    expect(asked[1]!.options).toMatchObject({ attempts: 7, delay: 30_000, backoff: 60_000 })
    expect(asked[1]!.payload.envelope).toEqual(['bob@example.com'])
    expect(logger.warn).toHaveBeenCalledWith('The mail server refused some recipients', {
      messageId,
      rejected: 1,
    })
    expect(adapter.failed).toEqual([])
  })

  it('tries again when the job of those refused for now is itself refused in part', async () => {
    const times = new Map([
      ['<bob@', 1],
      ['<cal@', 3],
    ])
    const smtpd = await server((command) => {
      for (const [who, left] of times) {
        if (!command.includes(who) || left === 0) continue
        times.set(who, left - 1)
        return '451 later'
      }
      return undefined
    })
    const { adapter, asked } = hurried()
    const { mailer } = await app(local(smtpd.port), adapter)
    await mailer.send({ ...hello, to: three })
    await adapter.idle()
    expect(smtpd.received.map((one) => one.to)).toEqual([
      ['RCPT TO:<ann@example.com>'],
      ['RCPT TO:<bob@example.com>'],
      ['RCPT TO:<cal@example.com>'],
    ])
    // No job has the id of the one that adds it, which a queue would take for the same job.
    const ids = asked.map((one) => one.options.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(asked[2]!.options).toMatchObject({ attempts: 6, delay: 60_000, backoff: 120_000 })
  })

  it('fails the job of one that is still refused after the last try', async () => {
    const smtpd = await server((c) => (c.includes('<bob@') ? '451 later' : undefined))
    const { adapter, asked } = hurried()
    await app(local(smtpd.port), adapter)
    await adapter.add(
      'hinojs.mail',
      prepare({ ...hello, to: ['ann@example.com', 'bob@example.com'] }, from),
      { attempts: 1, backoff: 0 },
    )
    await adapter.idle()
    expect(smtpd.received).toHaveLength(1)
    expect(adapter.failed).toHaveLength(1)
    // No job after the last try.
    expect(asked).toHaveLength(1)
  })

  it.each([
    ['for a moment', 2],
    ['for good', Infinity],
  ])('gives nobody a second copy when the queue takes no job %s', { timeout: 20_000 }, async (_, times) => {
    let greylisted = true
    const smtpd = await server((command) => {
      if (!command.includes('<bob@') || !greylisted) return undefined
      greylisted = false
      return '451 later'
    })
    const { adapter, asked } = hurried()
    const add = adapter.add
    let failures = times
    adapter.add = (queue, payload, options) =>
      (payload as { envelope?: unknown }).envelope && failures-- > 0
        ? Promise.reject(new Error('READONLY ann@example.com'))
        : add(queue, payload, options)
    const { mailer, logger } = await app(local(smtpd.port), adapter)
    const { messageId } = await mailer.send({ ...hello, to: ['ann@example.com', 'bob@example.com'] })
    await adapter.idle()
    const ann = smtpd.received.filter((one) => one.to.some((to) => to.includes('<ann@')))
    expect(ann).toHaveLength(1)
    if (times === 2) {
      expect(adapter.failed).toEqual([])
      expect(asked[1]!.payload.envelope).toEqual(['bob@example.com'])
      expect(smtpd.received.at(-1)!.to).toEqual(['RCPT TO:<bob@example.com>'])
    } else {
      expect(adapter.failed).toHaveLength(1)
      expect(adapter.failed[0]).toMatchObject({ attempt: 1, error: { cause: { code: 'EQUEUE' } } })
      const missing = { messageId, rejected: 1 }
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('not queued again'), missing)
      const error = adapter.failed[0]!.error as Error
      const said = [
        error.message,
        (error.cause as Error).stack,
        ((error.cause as Error).cause as Error).stack,
      ]
      expect(JSON.stringify([said, logger.error.mock.calls])).not.toContain('ann@')
    }
  })

  it('refuses an envelope that is not a part of to', async () => {
    const transport = memoryMail()
    const { adapter } = await app(transport)
    const job = { ...prepare(hello, from), envelope: ['eve@evil.example'] }
    await adapter.add('hinojs.mail', job, { attempts: 8, backoff: 0 })
    await adapter.idle()
    expect(transport.sent).toEqual([])
    expect(adapter.failed[0]!.attempt).toBe(1)
  })
})

describe('a url with a "%" that is not encoded', () => {
  it.each(['smtps://user:50%off@h.example', 'smtps://us%er:x@h.example'])('%s says what to write', (url) => {
    let error: Error | undefined
    try {
      smtp({ url })
    } catch (thrown) {
      error = thrown as Error
    }
    expect(error!.message).toContain('Write it as "%25"')
    expect(error!.message).not.toContain('off')
    expect(() => smtp({ url: 'smtps://user:50%25off@h.example' })).not.toThrow()
  })
})

describe('what a failure says', () => {
  const failure = (port: number, url = `smtp://127.0.0.1:${port}`) =>
    smtp({ url, plaintext: true })
      .send(prepare(hello, from) as never)
      .then(
        () => undefined,
        (error: MailError) => error,
      )

  it('names a system or TLS code that is safe to name', async () => {
    const down = await smtpServer()
    await down.close()
    expect(await failure(down.port)).toMatchObject({ reason: 'ECONNREFUSED' })
    const smtpd = await server()
    const tls = await failure(smtpd.port, `smtps://127.0.0.1:${smtpd.port}`)
    expect(tls?.reason).toMatch(/^ERR_SSL_/)
    expect(tls?.message).toContain(tls!.reason!)
  })

  it('is final only for a refused recipient or message, not for a refused sender', async () => {
    const sender = await server((c) => (c.startsWith('MAIL') ? '530 log in first' : undefined))
    expect(await failure(sender.port)).toMatchObject({ permanent: false, responseCode: 530 })
    const later = await server((c) => (c.startsWith('RCPT') ? '451 later' : undefined))
    expect(await failure(later.port)).toMatchObject({ permanent: false, responseCode: 451 })
    const never = await server((c) => (c.startsWith('RCPT') ? '550 no' : undefined))
    expect(await failure(never.port)).toMatchObject({ permanent: true })
  })

  it('is final for a message that is too large for the server', async () => {
    const smtpd = await server((c) => (c === 'END' ? '552 too large' : undefined))
    expect(await failure(smtpd.port)).toMatchObject({ code: 'EMESSAGE', responseCode: 552, permanent: true })
  })

  it('keeps the class and the place of a bug in a transport, and not its words', async () => {
    function brokenHere(): never {
      throw new TypeError('cannot read ann@example.com')
    }
    const { mailer } = await app({
      async send(): Promise<undefined> {
        brokenHere()
      },
    })
    const error = (await mailer.sendNow(hello).catch((thrown: Error) => thrown)) as MailError
    expect(error.code).toBe('TypeError')
    expect(error.stack).toMatch(/\n\s+at brokenHere .*mail\.test\.ts/)
    expect(error.stack).not.toContain('ann@')
  })

  it('is what Hino says about its own setup', async () => {
    const bare = await createApp({
      logger: false,
      plugins: [queues(), mail({ transport: memoryMail(), from })],
    })
    closing.push(() => bare.close())
    await expect(
      bare.get(Mailer).sendNow({ ...hello, attachments: [{ filename: 'a', key: 'k' }] }),
    ).rejects.toThrow('needs the storage() plugin')
  })

  it('closes at once, though the server does not answer QUIT', async () => {
    const smtpd = await server((c) => (c === 'QUIT' ? '' : undefined))
    const transport = local(smtpd.port)
    await transport.send(prepare(hello, from) as never)
    await transport.close?.()
    await vi.waitFor(() => expect(smtpd.open()).toBe(0), { timeout: 15_000 })
  })
})

describe('replyTo', () => {
  it('is one address, checked as the others, and is sent', async () => {
    const smtpd = await server()
    const { mailer } = await app(local(smtpd.port))
    await mailer.sendNow({ ...hello, replyTo: { name: 'Help', address: 'help@shop.example' } })
    expect(smtpd.received[0]!.data).toContain('Reply-To: Help <help@shop.example>')
    expect(() => prepare({ ...hello, replyTo: 'a@b.example\r\nBcc: x' }, from)).toThrow('replyTo')
    expect(() => prepare({ ...hello, replyTo: ['a@b.example'] as never }, from)).toThrow('replyTo')
  })

  it.each([
    ['on the mail', { bcc: [] }],
    ['on an attachment', { attachments: [{ filename: 'a', key: 'k', disposition: 'inline' }] }],
  ])('a job with a field this version does not know %s fails and is tried again', async (_, extra) => {
    const transport = memoryMail()
    const { app: made, adapter } = await app(transport)
    await made.get(Storage).put('k', 'x', { contentType: 'text/plain' })
    await adapter.add('hinojs.mail', { ...prepare(hello, from), ...extra }, { attempts: 3, backoff: 0 })
    await adapter.idle()
    expect(transport.sent).toEqual([])
    expect(adapter.failed[0]!.attempt).toBe(3)
  })
})

describe('attachments from storage of which one cannot be asked for', () => {
  it('cancels the others, which may hold a connection', async () => {
    let cancelled = 0
    const files = memoryStorage()
    files.get = async (key) => {
      if (key === 'broken') throw new Error('store down')
      await new Promise((done) => setTimeout(done, 20))
      return { size: 1, contentType: 'a/b', stream: new ReadableStream({ cancel: () => void cancelled++ }) }
    }
    const made = await createApp({
      logger: false,
      plugins: [queues(), mail({ transport: memoryMail(), from }), storage({ adapter: files })],
    })
    closing.push(() => made.close())
    const attachments = ['a', 'broken', 'b'].map((key) => ({ filename: key, key }))
    await expect(made.get(Mailer).sendNow({ ...hello, attachments })).rejects.toMatchObject({ code: 'Error' })
    expect(cancelled).toBe(2)
  })
})

describe('the size of attachments from storage', () => {
  it('is checked by the stored size, before anything is read', async () => {
    let read = 0
    const files = memoryStorage()
    const get = files.get.bind(files)
    files.get = async (key) => ({
      ...(await get(key))!,
      size: 13 * 1024 * 1024,
      stream: new ReadableStream({ pull: () => void read++ }, { highWaterMark: 0 }),
    })
    const adapter = memoryQueue()
    const made = await createApp({
      logger: false,
      plugins: [queues({ adapter }), mail({ transport: memoryMail(), from }), storage({ adapter: files })],
    })
    closing.push(() => made.close())
    await made.get(Storage).put('a', 'x', { contentType: 'text/plain' })
    await made.get(Mailer).send({
      ...hello,
      attachments: [
        { filename: '1', key: 'a' },
        { filename: '2', key: 'a' },
      ],
    })
    await adapter.idle()
    expect(read).toBe(0)
    expect(adapter.failed[0]!.attempt).toBe(1)
    expect((adapter.failed[0]!.error as Error).message).toContain('more than 25 MB')
  })
})

describe('attachments from storage while they are read', () => {
  const MB = 1024 * 1024
  /** Storage whose files say they have one byte, whatever they give. */
  const sending = async (streams: Record<string, () => ReadableStream<Uint8Array>>) => {
    const files = memoryStorage()
    files.get = async (key) => ({ size: 1, contentType: 'a/b', stream: streams[key]!() })
    const transport = memoryMail()
    const made = await createApp({
      logger: false,
      plugins: [queues(), mail({ transport, from }), storage({ adapter: files })],
    })
    closing.push(() => made.close())
    const attachments = Object.keys(streams).map((key) => ({ filename: key, key }))
    return { transport, sent: made.get(Mailer).sendNow({ ...hello, attachments }) }
  }

  it('closes the others when one breaks', async () => {
    const cancelled: string[] = []
    const waiting = (key: string) => () =>
      new ReadableStream<Uint8Array>({ cancel: () => void cancelled.push(key) })
    const { sent, transport } = await sending({
      a: waiting('a'),
      broken: () =>
        new ReadableStream({
          async pull() {
            await new Promise((done) => setTimeout(done, 10))
            throw new RangeError('connection lost')
          },
        }),
      b: waiting('b'),
    })
    await expect(sent).rejects.toMatchObject({ code: 'RangeError' })
    expect(cancelled.sort()).toEqual(['a', 'b'])
    expect(transport.sent).toEqual([])
  })

  it('counts what is read, for a file that is larger than its stored size', async () => {
    let given = 0
    let cancelled = 0
    const endless = () =>
      new ReadableStream<Uint8Array>({
        pull(out) {
          // An end, so that the test fails without the limit and does not hang.
          if (given++ >= 60) return out.close()
          out.enqueue(new Uint8Array(MB))
        },
        cancel: () => void cancelled++,
      })
    const { sent } = await sending({ a: endless, b: endless })
    await expect(sent).rejects.toMatchObject({ code: 'EATTACHMENT', permanent: true })
    expect(given).toBeLessThan(35)
    expect(cancelled).toBe(2)
  })

  it('sends what is within the limit, whole and in order', async () => {
    const parts = (...bytes: number[]) =>
      new ReadableStream<Uint8Array>({
        start(out) {
          for (const byte of bytes) out.enqueue(new Uint8Array([byte]))
          out.close()
        },
      })
    const { sent, transport } = await sending({ a: () => parts(1, 2, 3), b: () => parts() })
    await sent
    expect(transport.sent[0]!.attachments!.map((file) => [...(file.content as Uint8Array)])).toEqual([
      [1, 2, 3],
      [],
    ])
  })
})
