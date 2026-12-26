// `s3Storage` against a real S3-compatible server. Needs one:
// S3_ENDPOINT=http://127.0.0.1:7070 S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… pnpm test
// CI runs RustFS, which checks signatures as S3 does.
import { randomBytes } from 'node:crypto'
import { AwsClient } from 'aws4fetch'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { Storage } from '../../src/storage/index.js'
import { s3Storage } from '../../src/storage/s3.js'
import { chunked, read, storageContract, streamOf, textOf } from '../storage/contract.js'

const endpoint = process.env.S3_ENDPOINT
const accessKeyId = process.env.S3_ACCESS_KEY_ID ?? ''
const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY ?? ''
const region = 'us-east-1'
const MiB = 1024 * 1024

describe.skipIf(!endpoint)('storage over S3', () => {
  const bucket = `${endpoint}/hino-test-${Date.now()}`
  const options = { url: bucket, region, accessKeyId, secretAccessKey }
  const admin = () => new AwsClient({ accessKeyId, secretAccessKey, region, service: 's3', retries: 0 })

  beforeAll(async () => {
    // A server that a CI job has just started may not answer yet.
    await vi.waitFor(async () => expect((await admin().fetch(bucket, { method: 'PUT' })).status).toBe(200), {
      timeout: 15_000,
      interval: 500,
    })
  })

  /** Multipart uploads that were begun and neither completed nor aborted. */
  async function openUploads() {
    const response = await admin().fetch(`${bucket}?uploads=`)
    expect(response.status).toBe(200)
    return (await response.text()).match(/<UploadId>/g)?.length ?? 0
  }

  storageContract('s3Storage', () => s3Storage(options))

  const files = () => new Storage(s3Storage(options))

  test('a multipart upload that fails leaves no parts', async () => {
    const before = await openUploads()
    // Seen while it runs, so that the count at the end means something.
    let seen = 0
    let pulls = 0
    const source = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          if (++pulls <= 3) return controller.enqueue(new Uint8Array(9 * MiB))
          seen = await openUploads()
          controller.error(new Error('broken'))
        },
      },
      { highWaterMark: 0 },
    )
    await expect(files().put('parts', source)).rejects.toThrow('broken')
    expect(seen).toBe(before + 1)
    expect(await openUploads()).toBe(before)
    expect(await files().get('parts')).toBeUndefined()
  })

  test('a part that the store refuses cancels the source and leaves no parts', async () => {
    const before = await openUploads()
    let pulls = 0
    let cancelled = false
    const source = new ReadableStream<Uint8Array>({
      async pull(controller) {
        // The upload is taken away under the adapter after its first parts.
        if (++pulls === 6) {
          const list = await (await admin().fetch(`${bucket}?uploads=`)).text()
          const id = /<UploadId>([^<]*)</.exec(list)![1]!
          await admin().fetch(`${bucket}/refused?uploadId=${encodeURIComponent(id)}`, { method: 'DELETE' })
        }
        if (pulls > 10) controller.close()
        else controller.enqueue(new Uint8Array(5 * MiB))
      },
      cancel: () => {
        cancelled = true
      },
    })
    await expect(files().put('refused', source)).rejects.toThrow(
      'could not store "refused": 404 NoSuchUpload',
    )
    expect(cancelled).toBe(true)
    expect(await openUploads()).toBe(before)
  })

  test('a bucket that is not there is an error, not a missing file', async () => {
    const other = new Storage(s3Storage({ ...options, url: `${endpoint}/no-such-bucket-at-all` }))
    await expect(other.get('k')).rejects.toThrow('404 NoSuchBucket')
    await expect(other.put('k', 'x')).rejects.toThrow('NoSuchBucket')
    await expect(other.delete('k')).rejects.toThrow('NoSuchBucket')
    await expect(other.put('k', streamOf(chunked(new Uint8Array(9 * MiB))).stream)).rejects.toThrow(
      'NoSuchBucket',
    )
  })

  test('a wrong secret is an error that names no credential', async () => {
    const secret = 'not-the-secret-at-all'
    const other = new Storage(s3Storage({ ...options, secretAccessKey: secret }))
    for (const call of [() => other.put('k', 'x'), () => other.get('k'), () => other.delete('k')]) {
      const error = await call().then(
        () => undefined,
        (reason: Error) => reason,
      )
      expect(error?.message).toContain('403 SignatureDoesNotMatch')
      expect(`${error?.stack} ${JSON.stringify(error)}`).not.toContain(secret)
      expect(error?.message).not.toContain(accessKeyId)
    }
  })

  test('a signed download gives the file as an attachment, until it expires', async () => {
    await files().put('signed/page', '<script>1</script>', { contentType: 'text/html' })
    const url = await files().signDownload('signed/page', { expiresIn: 2000 })
    expect(url).not.toContain(secretAccessKey)
    const got = await fetch(url)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-disposition')).toBe('attachment')
    expect(await got.text()).toBe('<script>1</script>')

    // Neither the query nor the key can be changed.
    const inline = new URL(url)
    inline.searchParams.set('response-content-disposition', 'inline')
    expect((await fetch(inline)).status).toBe(403)
    const bare = new URL(url)
    bare.searchParams.delete('response-content-disposition')
    expect((await fetch(bare)).status).toBe(403)
    expect((await fetch(url.replace('signed/page', 'signed/other'))).status).toBe(403)
    expect((await fetch(url, { method: 'DELETE' })).status).toBe(403)
    const longer = new URL(url)
    longer.searchParams.set('X-Amz-Expires', '600')
    expect((await fetch(longer)).status).toBe(403)

    await new Promise((done) => setTimeout(done, 3500))
    expect((await fetch(url)).status).toBe(403)
  })

  test.each([
    ['report.pdf', 'filename="report.pdf"', "filename*=UTF-8''report.pdf"],
    [
      'a "b"; c=d\r\nSet-Cookie: x.txt',
      'filename="a _b_; c=d__Set-Cookie: x.txt"',
      "filename*=UTF-8''a%20%22b%22%3B%20c%3Dd__Set-Cookie%3A%20x.txt",
    ],
    [
      "Résumé (1)*'%.pdf",
      `filename="R_sum_ (1)*'_.pdf"`,
      "filename*=UTF-8''R%C3%A9sum%C3%A9%20%281%29%2A%27%25.pdf",
    ],
    ['../..\\x\ud800.png', 'filename=".._.._x_.png"', "filename*=UTF-8''.._.._x_.png"],
  ])('a signed download is named %j', async (filename, plain, whole) => {
    await files().put('named', 'x')
    const got = await fetch(await files().signDownload('named', { expiresIn: 60_000, filename }))
    expect(got.status).toBe(200)
    expect(got.headers.get('content-disposition')).toBe(`attachment; ${plain}; ${whole}`)
    expect(got.headers.get('set-cookie')).toBeNull()
    await got.body?.cancel()
  })

  // The store does what it was asked, and the answer does not arrive.
  describe('when the answer to the end of a multipart upload is lost', () => {
    afterEach(() => void vi.unstubAllGlobals())

    const losing = (lose: (request: Request) => boolean) => {
      const real = globalThis.fetch
      vi.stubGlobal('fetch', async (request: Request) => {
        const response = await real(request)
        if (!lose(request)) return response
        await response.arrayBuffer()
        throw new TypeError('fetch failed')
      })
    }
    const isEnd = (request: Request) => request.method === 'POST' && request.url.includes('uploadId=')

    test('once: the put succeeds, since the file is there with its ETag', async () => {
      let ends = 0
      losing((request) => isEnd(request) && ++ends === 1)
      const bytes = new Uint8Array(randomBytes(17 * MiB))
      await files().put('lost', streamOf(chunked(bytes)).stream)
      vi.unstubAllGlobals()
      expect(ends).toBeGreaterThan(1)
      expect((await files().get('lost'))?.size).toBe(bytes.length)
    })

    test('and the file cannot be asked for: the error says that nobody knows', async () => {
      losing((request) => isEnd(request) || request.method === 'HEAD')
      await expect(files().put('unknown', streamOf([new Uint8Array(9 * MiB)]).stream)).rejects.toThrow(
        'it is not known whether "unknown" was stored',
      )
    })
  })

  test('a file replaced before its first read fails, and one that is read holds what it began', async () => {
    await files().put('swap', 'first')
    const stale = (await files().get('swap'))!
    await files().put('swap', 'other')
    await expect(read(stale.stream)).rejects.toThrow('replaced or deleted')
    const gone = (await files().get('swap'))!
    await files().delete('swap')
    await expect(read(gone.stream)).rejects.toThrow('replaced or deleted')
  })

  describe('a signed upload', () => {
    const picture = new Uint8Array(randomBytes(1000))
    const sign = (key: string) =>
      files().signUpload(key, { expiresIn: 60_000, contentType: 'image/png', size: picture.length })
    const send = (signed: Awaited<ReturnType<typeof sign>>, body = picture, headers = {}) =>
      fetch(signed.url, {
        method: signed.method,
        headers: { ...signed.headers, ...headers },
        body: body as RequestInit['body'],
      })

    test('stores what was signed for', async () => {
      const signed = await sign('up/a')
      expect(signed.method).toBe('PUT')
      expect(signed.headers).toEqual({ 'content-type': 'image/png' })
      expect((await send(signed)).status).toBe(200)
      const file = await files().get('up/a')
      expect(file).toMatchObject({ size: 1000, contentType: 'image/png' })
      expect(await read(file!.stream)).toEqual(picture)
    })

    test.each([
      ['another type', picture, { 'content-type': 'text/html' }],
      ['a byte less', picture.subarray(1), {}],
      ['a byte more', new Uint8Array(1001), {}],
      ['nothing', new Uint8Array(), {}],
    ])('refuses %s', async (_name, body, headers) => {
      const signed = await sign('up/refused')
      expect((await send(signed, body, headers)).status).toBe(403)
      expect(await files().get('up/refused')).toBeUndefined()
    })

    test('refuses another key, another method and a changed query', async () => {
      const signed = await sign('up/b')
      expect((await send({ ...signed, url: signed.url.replace('up/b', 'up/c') })).status).toBe(403)
      expect((await fetch(signed.url)).status).toBe(403)
      expect((await send({ ...signed, url: `${signed.url}&tagging=` })).status).toBe(403)
      expect(await files().get('up/c')).toBeUndefined()
    })

    test('a header that makes the store copy another file does not work', async () => {
      await files().put('up/private', 'p'.repeat(1000))
      const signed = await sign('up/thief')
      const copied = await send(signed, picture, {
        'x-amz-copy-source': `/${bucket.split('/').pop()}/up/private`,
      })
      const thief = await textOf(files(), 'up/thief')
      expect(thief ?? '').not.toContain('pppp')
      expect([200, 400, 403, 501]).toContain(copied.status)
    })

    // They are not in the signature, and S3 refuses every `x-amz-` header that is not.
    test.each([
      ['x-amz-acl', 'public-read'],
      ['x-amz-meta-x', 'y'],
      ['x-amz-website-redirect-location', 'https://evil.example/'],
    ])('refuses the header %s, which the client added', async (name, value) => {
      const signed = await sign('up/header')
      expect((await send(signed, picture, { [name]: value })).status).toBe(403)
      expect(await files().get('up/header')).toBeUndefined()
    })

    // Not enforced, and said so in the guide. `get` refuses what `fetch` would unpack.
    test('a file with a Content-Encoding that the client added is not read', async () => {
      const signed = await sign('up/encoded')
      const response = await send(signed, picture, { 'content-encoding': 'gzip' })
      if (response.status !== 200) return
      await expect(files().get('up/encoded')).rejects.toThrow('Content-Encoding')
    })

    test('the URL can be used again until it expires', async () => {
      const signed = await sign('up/twice')
      expect((await send(signed)).status).toBe(200)
      expect((await send(signed, new Uint8Array(1000))).status).toBe(200)
      expect(await read((await files().get('up/twice'))!.stream)).toEqual(new Uint8Array(1000))
    })
  })
})

describe('s3Storage options', () => {
  const given = { url: 'http://127.0.0.1:1/b', region: 'r', accessKeyId: 'a', secretAccessKey: 's' }

  test.each(['url', 'region', 'accessKeyId', 'secretAccessKey'] as const)('%s must be given', (name) => {
    expect(() => s3Storage({ ...given, [name]: '' })).toThrow(`\`${name}\` is missing`)
  })

  test.each(['b', 'ftp://host/b', 'http://key:secret@host/b', 'http://host/b?x=1', 'http://host/b#x'])(
    '%s is not the URL of a bucket',
    (url) => {
      expect(() => s3Storage({ ...given, url })).toThrow('URL of the bucket')
    },
  )

  test.each([
    [undefined, 'attachment'],
    ['', 'attachment'],
    ['a"b\r\n€.txt', `attachment; filename="a_b___.txt"; filename*=UTF-8''a%22b__%E2%82%AC.txt`],
    ['n'.repeat(300), `attachment; filename="${'n'.repeat(200)}"; filename*=UTF-8''${'n'.repeat(200)}`],
  ])('the name of a signed download %j is written as %s', async (filename, disposition) => {
    const files = new Storage(s3Storage(given))
    const url = await files.signDownload('k', {
      expiresIn: 60_000,
      ...(filename === undefined ? {} : { filename }),
    })
    expect(new URL(url).searchParams.get('response-content-disposition')).toBe(disposition)
    // S3 reads a "+" in a query as a plus: a space is "%20".
    expect(new URL(url).search).not.toContain('+')
  })

  test('a signed URL is made without a server, with the session token and no secret', async () => {
    const files = new Storage(
      s3Storage({
        url: 'https://b.s3.eu-central-1.amazonaws.com/',
        region: 'eu-central-1',
        accessKeyId: 'AKID',
        secretAccessKey: 'SECRET',
        sessionToken: 'TOKEN',
      }),
    )
    const url = new URL(await files.signDownload('a/b', { expiresIn: 60_000 }))
    expect(url.origin + url.pathname).toBe('https://b.s3.eu-central-1.amazonaws.com/a/b')
    expect(url.searchParams.get('X-Amz-Security-Token')).toBe('TOKEN')
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60')
    const rounded = new URL(await files.signDownload('a', { expiresIn: 1999 }))
    expect(rounded.searchParams.get('X-Amz-Expires')).toBe('1')
    expect(url.href).not.toContain('SECRET')
    const upload = await files.signUpload('a', { expiresIn: 1000, size: 5, contentType: 'a/b' })
    expect(new URL(upload.url).searchParams.get('X-Amz-SignedHeaders')).toBe(
      'content-length;content-type;host',
    )
  })
})
