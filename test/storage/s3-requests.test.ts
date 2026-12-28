// What `s3Storage` asks of a store and makes of its answers, with `fetch` replaced: also the
// answers that a real server does not give on demand. test/s3 runs it against a real one.
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import type { Context } from 'hono'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { Controller, createApp, Get, type Input, inject } from '../../src/index.js'
import { Storage, storage } from '../../src/storage/index.js'
import { s3Storage } from '../../src/storage/s3.js'
import { chunked, HOSTILE_KEYS, read, storageContract, streamOf } from './contract.js'

const bucket = 'https://store.test/bucket'
const options = { url: bucket, region: 'r', accessKeyId: 'AKID', secretAccessKey: 'SECRET' }
const xml = (code: string, status: number) => new Response(`<Error><Code>${code}</Code></Error>`, { status })

const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('hex')

/** A store in memory that speaks as much S3 as the adapter does. */
function fakeStore(answer: (request: Request, url: URL) => Response | undefined = () => undefined) {
  const objects = new Map<string, { bytes: Uint8Array; type: string; etag: string }>()
  const uploads = new Map<string, { parts: Uint8Array[]; type: string }>()
  const asked: string[] = []
  const requests: Request[] = []
  let begun = 0

  vi.stubGlobal('fetch', async (request: Request) => {
    const url = new URL(request.url)
    const id = url.searchParams.get('uploadId')
    const call = `${request.method} ${url.pathname.slice('/bucket/'.length)}${url.search.replace(/uploadId=[^&]*/, 'id')}`
    asked.push(call)
    requests.push(request)
    const given = answer(request, url)
    if (given) return given
    const key = url.pathname
    const type = request.headers.get('content-type') ?? ''
    const bytes = new Uint8Array(await request.arrayBuffer())
    if (url.searchParams.has('uploads')) {
      const uploadId = `u${++begun}`
      uploads.set(uploadId, { parts: [], type })
      return new Response(`<R><UploadId>${uploadId}</UploadId></R>`)
    }
    if (id !== null) {
      const upload = uploads.get(id)
      if (!upload) return xml('NoSuchUpload', 404)
      if (request.method === 'PUT') {
        upload.parts[Number(url.searchParams.get('partNumber')) - 1] = bytes
        return new Response(null, { headers: { etag: `"${md5(bytes)}"` } })
      }
      uploads.delete(id)
      if (request.method === 'POST') {
        const digests = Buffer.concat(upload.parts.map((part) => Buffer.from(md5(part), 'hex')))
        const etag = `"${md5(digests)}-${upload.parts.length}"`
        objects.set(key, { bytes: Buffer.concat(upload.parts), type: upload.type, etag })
      }
      return new Response('<R/>')
    }
    if (request.method === 'PUT') objects.set(key, { bytes, type, etag: `"${md5(bytes)}"` })
    else if (request.method === 'DELETE') objects.delete(key)
    else {
      const object = objects.get(key)
      const head = request.method === 'HEAD'
      if (!object) return head ? new Response(null, { status: 404 }) : xml('NoSuchKey', 404)
      return new Response(head ? null : (object.bytes as RequestInit['body']), {
        headers: {
          'content-type': object.type,
          'content-length': String(object.bytes.length),
          etag: object.etag,
        },
      })
    }
    return new Response('')
  })
  return { asked, requests, uploads, objects }
}

/** The signature of a signed download, made from what a store sees of it, without the adapter's library. */
function signatureOf(host: string, path: string, query: Record<string, string>): string {
  const encode = (text: string) =>
    encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  const hmac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest()
  const search = Object.entries(query)
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .sort()
    .join('&')
  const canonical = ['GET', path, search, `host:${host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n')
  const time = query['X-Amz-Date']!
  const scope = [time.slice(0, 8), options.region, 's3', 'aws4_request']
  const hashed = createHash('sha256').update(canonical).digest('hex')
  const key = scope.reduce<string | Buffer>(hmac, `AWS4${options.secretAccessKey}`)
  return hmac(key, ['AWS4-HMAC-SHA256', time, scope.join('/'), hashed].join('\n')).toString('hex')
}

/** A broken connection, as `fetch` tells of it. */
const dropped = (): never => {
  throw new TypeError('fetch failed')
}

afterEach(() => void vi.unstubAllGlobals())

storageContract('s3Storage with a fake store', () => {
  fakeStore()
  return s3Storage(options)
})

describe('s3Storage', () => {
  const files = () => new Storage(s3Storage(options))
  const large = () => streamOf(chunked(new Uint8Array(17 * 1024 * 1024))).stream

  test('a short stream is one request, a long one a multipart upload', async () => {
    const { asked } = fakeStore()
    await files().put('s', streamOf([new Uint8Array(5)]).stream)
    await files().put('l', large())
    expect(asked).toEqual([
      'PUT s',
      'POST l?uploads=',
      'PUT l?partNumber=1&id',
      'PUT l?partNumber=2&id',
      'PUT l?partNumber=3&id',
      'POST l?id',
    ])
  })

  test.each([
    [
      'an error inside a 200 at the end',
      'POST',
      () => new Response('<Error><Code>InternalError</Code></Error>'),
      'it is not known whether "k" was stored',
    ],
    ['a part without an ETag', 'PUT', () => new Response(''), 'no ETag'],
    ['a part that is refused', 'PUT', () => xml('AccessDenied', 403), '403 AccessDenied'],
  ])('%s fails the put and aborts the upload', async (_name, method, response, message) => {
    const store = fakeStore((request, url) =>
      request.method === method && url.searchParams.has('uploadId') ? response() : undefined,
    )
    await expect(files().put('k', large())).rejects.toThrow(message)
    expect(store.asked.at(-1)).toBe('DELETE k?id')
    expect(store.uploads.size).toBe(0)
  })

  test('the error of the put is kept when the abort fails too', async () => {
    fakeStore((request, url) => {
      if (url.searchParams.has('uploadId') && request.method !== 'POST') return xml('Denied', 403)
      return undefined
    })
    await expect(files().put('k', large())).rejects.toThrow('could not store "k": 403 Denied')
  })

  test('an answer without an upload id is an error', async () => {
    fakeStore((_request, url) => (url.searchParams.has('uploads') ? new Response('<R/>') : undefined))
    await expect(files().put('k', large())).rejects.toThrow('began no upload')
  })

  test('a request that the store answers with 503 is sent again', async () => {
    let failures = 2
    const { asked } = fakeStore(() => (failures-- > 0 ? xml('SlowDown', 503) : undefined))
    await files().put('k', 'x')
    expect(asked).toHaveLength(3)
  })

  test('a redirect is not followed', async () => {
    let redirect: string | undefined
    fakeStore((request) => {
      redirect = request.redirect
      return new Response(null, { status: 307, headers: { location: 'http://elsewhere.test/' } })
    })
    await expect(files().get('k')).rejects.toThrow('could not read "k": 307')
    expect(redirect).toBe('manual')
  })

  test.each([
    ['encoded', { 'content-length': '1', 'content-encoding': 'gzip' }],
    ['without a length', {}],
  ])('a file that is %s is not read', async (_name, headers) => {
    fakeStore(() => new Response(null, { headers: headers as Record<string, string> }))
    await expect(files().get('k')).rejects.toThrow('is not read')
  })

  test('a file without a type and with an identity encoding is read', async () => {
    fakeStore((request) => {
      const headers = { 'content-length': '1', 'content-encoding': 'identity', etag: '"e"' }
      return new Response(request.method === 'HEAD' ? null : new Uint8Array([1]), { headers })
    })
    const file = await files().get('k')
    expect(file?.contentType).toBe('application/octet-stream')
    expect(await read(file!.stream)).toHaveLength(1)
  })

  test.each(['PUT', 'DELETE'])('a %s whose connection breaks is sent again', async (method) => {
    let failures = 2
    const { asked } = fakeStore((request) =>
      request.method === method && failures-- > 0 ? dropped() : undefined,
    )
    await (method === 'PUT' ? files().put('k', 'x') : files().delete('k'))
    expect(asked).toHaveLength(3)
  })

  test('a part whose connection breaks is sent again with its own bytes', async () => {
    let failures = 1
    const { objects } = fakeStore((_request, url) =>
      url.searchParams.get('partNumber') === '2' && failures-- > 0 ? dropped() : undefined,
    )
    const bytes = new Uint8Array(randomBytes(17 * 1024 * 1024))
    await files().put('k', streamOf(chunked(bytes)).stream)
    expect(Buffer.from(objects.get('/bucket/k')!.bytes).equals(bytes)).toBe(true)
  })

  test('after three more attempts the error of the connection is the error', async () => {
    const { asked } = fakeStore(dropped)
    await expect(files().put('k', 'x')).rejects.toThrow('fetch failed')
    expect(asked).toHaveLength(4)
  })

  // The answer to the end of an upload: what the file says then.
  test.each([
    ['broken connections', dropped],
    ['503', () => xml('SlowDown', 503)],
  ])('%s at the end of an upload: the put succeeds when the file is there', async (_name, lost) => {
    let ends = 0
    const store = fakeStore((request, url) => {
      if (request.method !== 'POST' || !url.searchParams.has('uploadId') || ++ends > 1) return undefined
      // Carried out, and then the answer does not arrive.
      const parts = store.uploads.get(url.searchParams.get('uploadId')!)!.parts
      const digests = Buffer.concat(parts.map((part) => Buffer.from(md5(part), 'hex')))
      store.objects.set(url.pathname, {
        bytes: Buffer.concat(parts),
        type: 'a/b',
        etag: `"${md5(digests)}-${parts.length}"`,
      })
      store.uploads.clear()
      return lost()
    })
    await files().put('k', large())
    expect(ends).toBe(2)
    expect(store.asked.at(-1)).toBe('HEAD k')
  })

  test.each([
    ['another file of the same size', '"0123-3"', String(17 * 1024 * 1024)],
    ['a file of another size', '', '5'],
  ])('a lost answer and %s is an outcome that nobody knows', async (_name, etag, length) => {
    fakeStore((request, url) => {
      if (request.method === 'HEAD')
        return new Response(null, { headers: { etag, 'content-length': length } })
      return request.method === 'POST' && url.searchParams.has('uploadId') ? dropped() : undefined
    })
    await expect(files().put('k', large())).rejects.toThrow('it is not known whether "k" was stored')
  })

  /** A store that ends an upload, loses its answers, and gives the parts and the file these ETags. */
  const losesTheEnd = (partTag: (bytes: Uint8Array) => string, fileTag: (parts: Uint8Array[]) => string) => {
    const parts: Uint8Array[] = []
    vi.stubGlobal('fetch', async (request: Request) => {
      const query = new URL(request.url).searchParams
      if (query.has('uploads')) return new Response('<R><UploadId>u</UploadId></R>')
      if (request.method === 'PUT') {
        const bytes = new Uint8Array(await request.arrayBuffer())
        parts[Number(query.get('partNumber')) - 1] = bytes
        return new Response('', { headers: { etag: partTag(bytes) } })
      }
      if (request.method === 'POST') return dropped()
      const size = parts.reduce((sum, part) => sum + part.length, 0)
      return new Response(null, { headers: { etag: fileTag(parts), 'content-length': String(size) } })
    })
  }
  const joined = (parts: Uint8Array[]) =>
    `${md5(Buffer.concat(parts.map((part) => Buffer.from(md5(part), 'hex'))))}-${parts.length}`

  test.each<[string, (tag: string) => string, (tag: string) => string]>([
    ['the parts', (tag) => tag.toUpperCase(), (tag) => tag],
    ['the file', (tag) => tag, (tag) => tag.toUpperCase()],
    ['both', (tag) => tag.toUpperCase(), (tag) => tag.toUpperCase()],
  ])('a lost answer, and capitals in the ETag of %s: the file is known', async (_name, ofPart, ofFile) => {
    losesTheEnd(
      (bytes) => `"${ofPart(md5(bytes))}"`,
      (parts) => `"${ofFile(joined(parts))}"`,
    )
    await files().put('k', large())
  })

  // With a key of KMS an ETag is not made from the content. Nothing then says that the file is this one.
  test.each<[string, string, string]>([
    [
      '32 digits that are no MD5',
      '"0123456789abcdef0123456789abcdef"',
      '"fedcba9876543210fedcba9876543210-3"',
    ],
    ['no digits at all', '"opaque-part"', '"opaque-file-3"'],
    // The MD5 of nothing, which such parts would come to.
    ['no digits, and the MD5 of nothing', '"opaque-part"', `"${md5(new Uint8Array())}-3"`],
  ])('a lost answer, and ETags of %s: it is not known', async (_name, part, file) => {
    losesTheEnd(
      () => part,
      () => file,
    )
    await expect(files().put('k', large())).rejects.toThrow('it is not known whether "k" was stored')
  })

  test('an error inside a 200 at the end is a 5xx: the end is asked for again', async () => {
    let ends = 0
    const { asked, objects } = fakeStore((request, url) =>
      request.method === 'POST' && url.searchParams.has('uploadId') && ++ends < 3
        ? new Response('<?xml version="1.0"?>\n<Error><Code>InternalError</Code></Error>')
        : undefined,
    )
    await files().put('k', large())
    expect(ends).toBe(3)
    expect(objects.get('/bucket/k')!.bytes).toHaveLength(17 * 1024 * 1024)
    expect(asked).not.toContain('DELETE k?id')
  })

  test('NoSuchUpload at the first attempt to end is a failure, not a lost answer', async () => {
    const { asked } = fakeStore((request, url) =>
      request.method === 'POST' && url.searchParams.has('uploadId') ? xml('NoSuchUpload', 404) : undefined,
    )
    await expect(files().put('k', large())).rejects.toThrow('could not store "k": 404 NoSuchUpload')
    expect(asked).not.toContain('HEAD k')
  })

  test('an upload holds one part, and what `fetch` copies of it, however many it sends', async () => {
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc') as () => void
    // Twice, with a pause: the memory of an array is freed beside the collection that found it dead.
    const collect = async () => {
      for (let i = 0; i < 2; i++) {
        gc()
        await new Promise((done) => setTimeout(done, 20))
      }
    }
    const held: number[] = []
    let before = 0
    vi.stubGlobal('fetch', async (request: Request) => {
      const url = new URL(request.url)
      if (url.searchParams.has('uploads')) return new Response('<R><UploadId>u</UploadId></R>')
      const part = url.searchParams.has('partNumber')
      // Read and dropped: this store keeps nothing.
      await request.arrayBuffer()
      if (part) {
        await collect()
        held.push(process.memoryUsage().arrayBuffers - before)
      }
      return new Response('', part ? { headers: { etag: '"e"' } } : {})
    })
    await collect()
    before = process.memoryUsage().arrayBuffers
    let chunks = 8 * 128
    const source = new ReadableStream<Uint8Array>({
      pull: (c) => (chunks-- > 0 ? c.enqueue(new Uint8Array(65536)) : c.close()),
    })
    await files().put('k', source)
    expect(held).toHaveLength(8)
    // The buffer of the part and the body of its request are 16 MiB.
    // The least of them: what is freed late raises a measure, what is kept raises every one.
    expect(Math.min(...held.slice(3))).toBeLessThan(24 * 1024 * 1024)
  })

  test('the store is asked not to encode, and the signature does not cover that', async () => {
    const { requests } = fakeStore()
    await files().put('k', 'x')
    await read((await files().get('k'))!.stream)
    expect(requests.map((request) => request.method)).toEqual(['PUT', 'HEAD', 'GET'])
    for (const request of requests) {
      expect(request.headers.get('accept-encoding')).toBe('identity')
      expect(request.headers.get('authorization')).not.toContain('accept-encoding')
    }
  })

  test('a delete that the store answers with NoSuchKey is no error', async () => {
    fakeStore(() => xml('NoSuchKey', 404))
    await files().delete('k')
  })

  test('a file that nobody reads is asked about and not for', async () => {
    const { asked } = fakeStore()
    await files().put('k', 'x')
    await (await files().get('k'))!.stream.cancel()
    await files().get('k')
    expect(asked).toEqual(['PUT k', 'HEAD k', 'HEAD k'])
  })

  test('a HEAD request to a route that sends a file asks the store for no content', async () => {
    @Controller('file')
    class FileController {
      private files = inject(Storage)

      @Get()
      async download(_input: Input, c: Context) {
        const file = (await this.files.get('k'))!
        return c.body(file.stream, 200, { 'content-length': String(file.size) })
      }
    }
    const { asked } = fakeStore()
    const app = await createApp({
      controllers: [FileController],
      plugins: [storage({ adapter: s3Storage(options) })],
    })
    await app.get(Storage).put('k', 'x')
    const head = await app.request('/file', { method: 'HEAD' })
    expect(head.headers.get('content-length')).toBe('1')
    expect(asked).toEqual(['PUT k', 'HEAD k'])
  })

  test('a stream that is cancelled while the file is asked for takes nothing', async () => {
    let cancelled = false
    fakeStore((request) => {
      const headers = { 'content-length': '1', etag: '"e"' }
      if (request.method === 'HEAD') return new Response(null, { headers })
      const body = new ReadableStream({
        cancel() {
          cancelled = true
        },
      })
      return new Response(body, { headers })
    })
    const reader = (await files().get('k'))!.stream.getReader()
    const reading = reader.read()
    await reader.cancel()
    await reading
    await vi.waitFor(() => expect(cancelled).toBe(true))
  })

  test.each([
    ['replaced', { 'content-length': '1', etag: '"other"' }, 200],
    ['refused', {}, 403],
  ])('a GET that is %s fails the stream', async (name, headers, status) => {
    fakeStore((request) =>
      request.method === 'HEAD'
        ? new Response(null, { headers: { 'content-length': '1', etag: '"e"' } })
        : new Response('x', { status, headers: headers as Record<string, string> }),
    )
    const file = (await files().get('k'))!
    await expect(read(file.stream)).rejects.toThrow(name === 'replaced' ? 'replaced or deleted' : '403')
  })

  test('a file stored between the two questions is given', async () => {
    let heads = 0
    const { objects } = fakeStore((request) => {
      if (request.method !== 'HEAD' || ++heads > 1) return undefined
      return new Response(null, { status: 404 })
    })
    objects.set('/bucket/k', { bytes: new Uint8Array([7]), type: 'a/b', etag: '"e"' })
    expect(await read((await files().get('k'))!.stream)).toEqual(new Uint8Array([7]))
  })

  test.each([403, 405])('a store that refuses HEAD with %i and allows GET gives the file', async (status) => {
    let heads = 0
    const { asked, objects } = fakeStore((request) => {
      if (request.method !== 'HEAD') return undefined
      // So that a loop without end fails the test and not the process.
      if (++heads > 5) throw new Error('asked without end')
      return new Response(null, { status })
    })
    objects.set('/bucket/k', { bytes: new Uint8Array([7, 8]), type: 'a/b', etag: '"e"' })
    const file = (await files().get('k'))!
    expect(file).toMatchObject({ size: 2, contentType: 'a/b' })
    expect(await read(file.stream)).toEqual(new Uint8Array([7, 8]))
    expect(asked).toEqual(['HEAD k', 'GET k', 'GET k'])
    expect(await files().get('none')).toBeUndefined()
  })

  // The adapter itself checks too, for a caller that goes past `Storage`.
  test.each([...HOSTILE_KEYS, 'k?acl', 'k#x', '../other-bucket/k'])(
    '%j asks the store nothing',
    async (key) => {
      const { asked } = fakeStore()
      const adapter = s3Storage(options)
      const calls = [
        () => adapter.put(key, new Uint8Array([1]), { contentType: 'a/b' }),
        () => adapter.get(key),
        () => adapter.delete(key),
        () => adapter.signDownload!(key, { expiresIn: 60_000 }),
        () => adapter.signUpload!(key, { expiresIn: 60_000, contentType: 'a/b', size: 1 }),
      ]
      for (const call of calls) await expect(call()).rejects.toThrow('is not a storage key')
      expect(asked).toEqual([])
    },
  )

  test('what turns the direction of a name is taken out, and names in Hebrew, Arabic and Persian stay', async () => {
    const named = async (filename: string) => {
      const url = new URL(await files().signDownload('k', { expiresIn: 60_000, filename }))
      const whole = url.searchParams.get('response-content-disposition')!.split("UTF-8''")[1]!
      return decodeURIComponent(whole)
    }
    expect(await named('invoice\u202Efdp.exe')).toBe('invoice_fdp.exe')
    expect(await named('\u202Aa\u202Bb\u202Cc\u202Dd\u2066e\u2067f\u2068g\u2069')).toBe('_a_b_c_d_e_f_g_')
    for (const name of [
      'חשבונית\u200F (1).pdf',
      'فاتورة\u200E-2\u061C.pdf',
      'می\u200Cخواهم.txt',
      '👩\u200D💻.png',
    ]) {
      expect(await named(name)).toBe(name)
    }
  })
})

describe('the URL of the bucket', () => {
  // The signature covers the path as S3 decodes it, where a "+" is a plus and not a space.
  test.each([
    ['https://store.test/team+a/b', '/team%2Ba/b/k'],
    ['https://store.test/team%2Ba/b', '/team%2Ba/b/k'],
    ['https://store.test/team%20a/b', '/team%20a/b/k'],
  ])('%s keeps its path in a request and in a signed URL', async (url, path) => {
    const { requests } = fakeStore()
    const files = new Storage(s3Storage({ ...options, url }))
    await files.put('k', 'x')
    const signed = new URL(await files.signDownload('k', { expiresIn: 60_000, filename: 'a b+c.txt' }))
    expect(new URL(requests[0]!.url).pathname).toBe(path)
    expect(signed.pathname).toBe(path)
    expect(signed.search).not.toContain('+')
    expect(signed.searchParams.get('response-content-disposition')).toContain('filename="a b+c.txt"')
    // What the store does: it signs the same request, with the path that it was asked for.
    const { 'X-Amz-Signature': signature, ...query } = Object.fromEntries(signed.searchParams)
    expect(signature).toBe(signatureOf(signed.host, path, query))
  })

  test.each([
    'https://store.test/b',
    'http://localhost:9000/b',
    'http://b.localhost:9000',
    'http://127.0.0.1:9000/b',
    'http://127.0.0.2:9000/b',
    'http://[::1]:9000/b',
  ])('%s is taken', (url) => {
    expect(() => s3Storage({ ...options, url })).not.toThrow()
  })

  test.each([
    'http://minio:9000/b',
    'http://10.0.0.5:9000/b',
    'http://store.test/b',
    'http://localhost.store.test/b',
    'http://127.0.0.1.store.test/b',
    'http://notlocalhost/b',
  ])('%s is refused, unless the application allows it', (url) => {
    expect(() => s3Storage({ ...options, url })).toThrow('allowHttp: true')
    expect(() => s3Storage({ ...options, url, allowHttp: false })).toThrow(new URL(url).host)
    expect(() => s3Storage({ ...options, url, allowHttp: true })).not.toThrow()
  })

  test('`allowHttp` allows http and nothing else', () => {
    expect(() => s3Storage({ ...options, url: 'ftp://store.test/b', allowHttp: true })).toThrow('http(s) URL')
  })
})

describe('a store that is silent', () => {
  const closing: Array<() => void> = []
  afterEach(() => {
    for (const close of closing.splice(0)) close()
  })
  /** A server on this machine that answers as it is told, or not at all. */
  async function silent(listener: RequestListener, timeout = 150) {
    const asked: string[] = []
    const server = createServer((request, response) => {
      asked.push(`${request.method} ${request.url!.replace(/uploadId=[^&]*/, 'id')}`)
      listener(request, response)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    closing.push(() => {
      server.closeAllConnections()
      server.close()
    })
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/b`
    return { asked, files: new Storage(s3Storage({ ...options, url, timeout })) }
  }

  test('is given up after `timeout`, and asked three times more', { timeout: 10_000 }, async () => {
    const { asked, files } = await silent(() => {})
    await expect(files.delete('k')).rejects.toThrow('the store was silent for 150 ms')
    expect(asked).toHaveLength(4)
  })

  test('once: the next attempt is taken', async () => {
    let failures = 1
    const { asked, files } = await silent((_request, response) => {
      if (failures-- <= 0) response.end()
    })
    await files.put('k', 'x')
    expect(asked).toHaveLength(2)
  })

  test('in the middle of a file fails the stream', { timeout: 10_000 }, async () => {
    const { files } = await silent((request, response) => {
      response.writeHead(200, { 'content-length': '10', etag: '"e"' })
      if (request.method === 'HEAD') response.end()
      else response.write('12345')
    })
    const file = (await files.get('k'))!
    await expect(read(file.stream)).rejects.toThrow('the store was silent for 150 ms')
  })

  test('is not one that sends slowly, nor one whose file is read slowly', { timeout: 10_000 }, async () => {
    const { files } = await silent((request, response) => {
      response.writeHead(200, { 'content-length': '8', etag: '"e"' })
      if (request.method === 'HEAD') return void response.end()
      let left = 8
      const timer = setInterval(() => {
        response.write('x')
        if (--left > 0) return
        clearInterval(timer)
        response.end()
      }, 60)
    })
    // 480 ms altogether, and never 150 without a byte.
    expect(await read((await files.get('k'))!.stream)).toHaveLength(8)
    const reader = (await files.get('k'))!.stream.getReader()
    let length = (await reader.read()).value!.length
    await new Promise((done) => setTimeout(done, 400))
    for (let next = await reader.read(); !next.done; next = await reader.read()) length += next.value.length
    expect(length).toBe(8)
  })

  test('is not one that takes a large body slowly, or puts a file together', {
    timeout: 20_000,
  }, async () => {
    const { asked, files } = await silent((request, response) => {
      const url = new URL(request.url!, 'http://x')
      const answer = () => {
        if (url.searchParams.has('uploads')) response.end('<R><UploadId>u</UploadId></R>')
        else response.writeHead(200, { etag: '"e"' }).end()
      }
      const slow = url.searchParams.has('partNumber') || request.method === 'POST'
      request.resume()
      request.on('end', () => setTimeout(answer, slow && !url.searchParams.has('uploads') ? 400 : 0))
    })
    await files.put('k', streamOf(chunked(new Uint8Array(9 * 1024 * 1024))).stream)
    // Each once. The last part is small, and so is given 150 ms and 32 more.
    expect(asked.filter((one) => one.includes('partNumber=1'))).toHaveLength(1)
    expect(asked.filter((one) => one === 'POST /b/k?id')).toHaveLength(1)
  })

  test.each([0, -1, 1.5, Number.NaN, 2 ** 31])('a `timeout` of %s is refused', (timeout) => {
    expect(() => s3Storage({ ...options, timeout })).toThrow('`timeout` is')
  })
})
