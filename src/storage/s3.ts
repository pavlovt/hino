// Files in an S3-compatible store, over its HTTP API. aws4fetch signs the requests; the rest is the
// few calls that are needed: put, get, delete, and the four of a multipart upload.
import { createHash } from 'node:crypto'
import { AwsClient, AwsV4Signer } from 'aws4fetch'
import { checkKey, DIRECTION, partsOf, type StorageAdapter } from './storage.js'

/**
 * A stream longer than this is sent in parts of this size, one at a time, from one buffer that is
 * filled again for each. S3 takes 10000 parts, which makes the largest file 78 GiB.
 */
const PART = 8 * 1024 * 1024
const MAX_PARTS = 10_000
/** How often a request is sent again. */
const RETRIES = 3
const RETRIED = new Set([429, 500, 502, 503, 504])
/** How long the store may be silent, unless the application says otherwise. */
const TIMEOUT = 30_000
/** The longest time of a timer. Node runs a longer one after 1 ms. */
const LONGEST = 2_147_483_647
/**
 * Bytes per millisecond that a body is given on top: `fetch` does not say how far it has come. It is
 * so slow that a part of an upload that moves is not cut before `fetch` itself would, after 5 minutes.
 */
const SLOWEST = 32

export interface S3StorageOptions {
  /**
   * The URL of the bucket, with the bucket in the host or in the path:
   * `https://my-bucket.s3.eu-central-1.amazonaws.com` or `http://127.0.0.1:9000/my-bucket`.
   */
  url: string
  /**
   * Allows a `url` with `http://` on another machine. Default `false`: files, and the signed URLs
   * that give access to them, can then be read on their way, and files can be changed. For a store in a network
   * of your own, such as `http://minio:9000/my-bucket` between containers. This machine
   * (`localhost`, `127.0.0.1`, `[::1]`) needs no permission.
   */
  allowHttp?: boolean
  /** Such as `eu-central-1`, or `auto` for Cloudflare R2. */
  region: string
  accessKeyId: string
  secretAccessKey: string
  /** With temporary credentials. They are not renewed. */
  sessionToken?: string
  /**
   * How long the store may be silent, in milliseconds: before it answers, and between two pieces
   * of a file that is read. Default 30 000. What is sent is given a second more for each 32 KB, and
   * the end of a multipart upload the five minutes that `fetch` allows. A request that is given
   * up is sent again, as one whose connection broke.
   */
  timeout?: number
}

interface Sent {
  /** In the query, from the `?` on. */
  query?: string
  headers?: Record<string, string>
  /** Bytes, so that the request can be sent again. */
  body?: Uint8Array | string
  /** The body of a good answer is left to the caller. */
  stream?: boolean
  /** The store may think for longer than `timeout`. */
  slow?: boolean
}

interface Answer {
  response: Response
  /** The body, which is read here unless it is the caller's. */
  text: string
  /** An attempt before this one may have been carried out: its answer was lost, or was a 5xx. */
  unsure: boolean
  /** Breaks off the request, for a body that is left to the caller. */
  abort: AbortController
}

const noop = () => {}
/** The names and addresses of this machine. `URL` has written an IPv4 address in full. */
const LOCAL = /^(?:(?:[^.]+\.)*localhost|127(?:\.\d+){3}|\[::1\])$/
/** An ETag that can be the MD5 of a part. The digits may be capitals. */
const MD5 = /^"?[\da-f]{32}"?$/i
const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1]
const escapeXml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('hex')

/**
 * `Content-Disposition` for a download (RFC 6266): a plain name for old clients and the whole one
 * after `filename*` (RFC 5987). Control characters, separators of folders and what turns the
 * direction of the text become "_".
 */
function attachment(filename: string | undefined): string {
  const name = Array.from(filename ?? '')
    .slice(0, 200)
    .join('')
    // Controls, halves of a surrogate pair and separators of folders.
    .replace(/[\p{Cc}\p{Cs}\\/]/gu, '_')
    .replace(DIRECTION, '_')
  if (!name) return 'attachment'
  const plain = name.replace(/[^ -~]|["%]/g, '_')
  const whole = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `attachment; filename="${plain}"; filename*=UTF-8''${whole}`
}

/** Keeps files in a bucket of an S3-compatible store. Needs `aws4fetch`. */
export function s3Storage(options: S3StorageOptions): StorageAdapter {
  const { region, accessKeyId, secretAccessKey, sessionToken, timeout = TIMEOUT } = options
  for (const name of ['url', 'region', 'accessKeyId', 'secretAccessKey'] as const) {
    // The value is not shown: it may be a secret in the wrong place.
    if (!options[name]) throw new Error(`hino: s3Storage(): \`${name}\` is missing`)
  }
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > LONGEST) {
    throw new Error(
      `hino: s3Storage(): \`timeout\` is ${timeout}. It is a whole number of milliseconds, from 1 to ${LONGEST}.`,
    )
  }
  const base = URL.canParse(options.url) ? new URL(options.url) : undefined
  if (
    !base ||
    !/^https?:$/.test(base.protocol) ||
    base.search ||
    base.hash ||
    base.username ||
    base.password
  ) {
    throw new Error(
      'hino: s3Storage(): `url` is the http(s) URL of the bucket, without a query or credentials',
    )
  }
  if (base.protocol === 'http:' && !LOCAL.test(base.hostname) && !options.allowHttp) {
    throw new Error(
      `hino: s3Storage(): \`url\` leads to ${base.host} over http, where files and signed URLs can be read on ` +
        'their way. Use https://, or `allowHttp: true` for a store in a network of your own.',
    )
  }
  // A "+" of a path is a plus, and `aws4fetch` would sign it as a space. A key has none.
  base.pathname = base.pathname.replaceAll('+', '%2B')
  const bucket = base.href.replace(/\/+$/, '')
  // Checked here too, for a caller that goes past `Storage`: `../` would lead to another bucket,
  // and a `?` to another thing than the file.
  const urlOf = (key: string) => {
    checkKey(key)
    return `${bucket}/${key}`
  }
  const credentials = {
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region,
    ...(sessionToken ? { sessionToken } : {}),
  }
  // Only its signature is used: its `fetch` does not repeat a request whose connection broke.
  const client = new AwsClient(credentials)

  /** Gives a request up after a silence of `time`. The function that is returned ends the wait. */
  function giveUpAfter(time: number, abort: AbortController): () => void {
    const silent = () => new Error(`hino: s3Storage(): the store was silent for ${time} ms`)
    const timer = setTimeout(() => abort.abort(silent()), Math.min(time, LONGEST))
    return () => clearTimeout(timer)
  }

  /**
   * Sends a request, and again after a broken connection, a silence, a 429 or a 5xx. Everything that is sent
   * here may be repeated: what it carries is bytes, and it does the same the second time. The end
   * of a multipart upload does not, which `complete` sees to.
   */
  async function send(method: string, key: string, sent: Sent = {}): Promise<Answer> {
    const { query = '', headers = {}, body, stream, slow } = sent
    const time = timeout + Math.ceil((body?.length ?? 0) / SLOWEST)
    let unsure = false
    for (let attempt = 0; ; attempt++) {
      const abort = new AbortController()
      const request = await client.sign(`${urlOf(key)}${query}`, {
        method,
        headers,
        body: (body ?? null) as RequestInit['body'],
        // A redirect is not followed: it would take the signed request elsewhere.
        redirect: 'manual',
        signal: abort.signal,
      })
      // After the signature, which a proxy that changes this header would otherwise break.
      request.headers.set('accept-encoding', 'identity')
      const answered = slow ? noop : giveUpAfter(time, abort)
      try {
        const response = await fetch(request)
        const text = stream && response.ok ? '' : await response.text()
        // The end of a multipart upload can fail after it answered 200, which is then a 5xx.
        const again = RETRIED.has(response.status) || (response.ok && /<Error>/.test(text))
        if (attempt === RETRIES || !again) return { response, text, unsure, abort }
        unsure ||= response.status !== 429
      } catch (error) {
        if (attempt === RETRIES) throw error
        unsure = true
      } finally {
        answered()
      }
      await new Promise((done) => setTimeout(done, Math.random() * 100 * 2 ** attempt))
    }
  }

  /** Without the URL and the message of the store, which may name the access key. */
  const failed = (what: string, key: string, status: number, body: string) =>
    new Error(`hino: s3Storage(): could not ${what} "${key}": ${status} ${tag(body, 'Code') ?? ''}`.trim())

  function done(what: string, key: string, { response, text }: Answer): string {
    if (!response.ok || /<Error>/.test(text)) throw failed(what, key, response.status, text)
    return text
  }

  async function putOnce(key: string, body: Uint8Array, contentType: string) {
    const headers = { 'content-type': contentType }
    done('store', key, await send('PUT', key, { headers, body }))
  }

  /** Whether the file of the key is the one that was just sent. */
  async function isStored(key: string, size: number, etag: string): Promise<boolean> {
    try {
      const { response } = await send('HEAD', key)
      return (
        response.ok &&
        response.headers.get('content-length') === String(size) &&
        // Some stores write the digits as capitals.
        response.headers.get('etag')?.toLowerCase() === etag
      )
    } catch {
      return false
    }
  }

  /**
   * Ends a multipart upload. When its answer is lost, the upload may be done, and to repeat it
   * answers `NoSuchUpload`: then the file says what happened.
   */
  async function complete(key: string, id: string, etags: string[], size: number) {
    const list = etags
      .map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`)
      .join('')
    const body = `<CompleteMultipartUpload>${list}</CompleteMultipartUpload>`
    let cause: unknown
    try {
      const answer = await send('POST', key, { query: `?${id}`, body, slow: true })
      const { response, text, unsure } = answer
      if (response.ok && !/<Error>/.test(text)) return
      cause = failed('store', key, response.status, text)
      if (!unsure && response.status < 500) throw cause
    } catch (error) {
      if (error === cause) throw error
      cause = error
    }
    // The ETag that S3 gives such a file: the MD5 of the MD5s of its parts, and their number. With
    // a key of KMS, ETags are something else, and then nothing says whose file it is.
    const digests = etags.map((etag) => Buffer.from(etag.replaceAll('"', ''), 'hex'))
    const etag = `"${md5(Buffer.concat(digests))}-${etags.length}"`
    if (etags.every((one) => MD5.test(one)) && (await isStored(key, size, etag))) return
    throw new Error(
      `hino: s3Storage(): it is not known whether "${key}" was stored: the store gave no clear ` +
        'answer to the end of the upload. Look with get() before you send it again.',
      { cause },
    )
  }

  async function putParts(
    key: string,
    first: Uint8Array,
    rest: AsyncIterator<{ bytes: Uint8Array; last: boolean }>,
    contentType: string,
  ) {
    const headers = { 'content-type': contentType }
    const started = done('store', key, await send('POST', key, { query: '?uploads=', headers }))
    const uploadId = tag(started, 'UploadId')
    if (!uploadId) throw new Error(`hino: s3Storage(): the store began no upload for "${key}"`)
    const id = `uploadId=${encodeURIComponent(uploadId)}`
    try {
      const etags: string[] = []
      let size = 0
      let bytes = first
      for (let last = false; ; ) {
        if (etags.length === MAX_PARTS) {
          throw new Error(`hino: s3Storage(): "${key}" is larger than ${MAX_PARTS} parts of ${PART} bytes`)
        }
        const query = `?partNumber=${etags.length + 1}&${id}`
        const answer = await send('PUT', key, { query, body: bytes })
        done('store', key, answer)
        const etag = answer.response.headers.get('etag')
        if (!etag) throw new Error(`hino: s3Storage(): the store gave no ETag for a part of "${key}"`)
        etags.push(etag)
        size += bytes.length
        if (last) break
        // Fills the buffer of the part that was just sent.
        ;({ bytes, last } = (await rest.next()).value)
      }
      await complete(key, id, etags, size)
    } catch (error) {
      // So that no parts are left, which would be paid for and seen by nobody.
      await send('DELETE', key, { query: `?${id}` }).catch(noop)
      throw error
    }
  }

  /** A signed URL, with the given headers as part of the signature. */
  async function sign(
    method: string,
    key: string,
    expiresIn: number,
    query: Record<string, string>,
    headers: Record<string, string> = {},
  ): Promise<string> {
    const url = new URL(urlOf(key))
    url.searchParams.set('X-Amz-Expires', String(expiresIn / 1000))
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
    const signer = new AwsV4Signer({
      ...credentials,
      method,
      url: url.href,
      headers,
      signQuery: true,
      // Without this, the content type and the length are left out of the signature.
      allHeaders: true,
    })
    const { url: signed } = await signer.sign()
    // The query is written as of a form, with "+" for a space, which S3 reads as a plus. A plus of a
    // value is "%2B" there, so each "+" is a space.
    signed.search = signed.search.replaceAll('+', '%20')
    return signed.href
  }

  /**
   * The content of a file, which is asked for at the first read: a stream that nobody reads, as
   * for a `HEAD` request or a look at the size, then holds no connection.
   */
  function contentOf(key: string, etag: string | null, size: number) {
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    let abort: AbortController | undefined
    let cancelled = false
    const begin = async () => {
      const headers: Record<string, string> = etag ? { 'if-match': etag } : {}
      const answer = await send('GET', key, { headers, stream: true })
      const { response } = answer
      abort = answer.abort
      const same =
        response.headers.get('content-length') === String(size) && response.headers.get('etag') === etag
      if (response.ok && same) {
        return (response.body ?? new Blob([]).stream()).getReader() as ReadableStreamDefaultReader<Uint8Array>
      }
      if (!response.ok && response.status !== 404 && response.status !== 412) {
        throw failed('read', key, response.status, answer.text)
      }
      await response.body?.cancel().catch(noop)
      throw new Error(`hino: s3Storage(): the file of "${key}" was replaced or deleted before it was read`)
    }
    return new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          reader ??= await begin()
          if (cancelled) return await reader.cancel()
          // Only while it is waited for: whoever reads the file may take any time.
          const arrived = giveUpAfter(timeout, abort!)
          const next = await reader.read().finally(arrived)
          if (cancelled) return
          if (next.done) controller.close()
          else controller.enqueue(next.value)
        },
        async cancel(reason) {
          cancelled = true
          await reader?.cancel(reason)
        },
      },
      { highWaterMark: 0 },
    )
  }

  return {
    async put(key, body, { contentType }) {
      if (body instanceof Uint8Array) return await putOnce(key, body, contentType)
      const parts = partsOf(body, PART)
      try {
        const { bytes, last } = (await parts.next()).value!
        if (last) await putOnce(key, bytes, contentType)
        else await putParts(key, bytes, parts, contentType)
      } finally {
        // Cancels the stream when storing failed before its end.
        await parts.return()
      }
    },

    async get(key) {
      let { response } = await send('HEAD', key)
      if (!response.ok) {
        // The answer to a `HEAD` says not why. A `GET` does: not every 404 is a missing file, and a
        // bucket that does not exist is a mistake to hear about.
        const answer = await send('GET', key, { stream: true })
        response = answer.response
        if (response.status === 404 && tag(answer.text, 'Code') === 'NoSuchKey') return undefined
        if (!response.ok) throw failed('read', key, response.status, answer.text)
        // Stored between the two, or a store that takes no `HEAD`. Its headers say the same. The
        // content is asked for again when it is read, so that nobody has to read it.
        await response.body?.cancel().catch(noop)
      }
      const { headers } = response
      const length = headers.get('content-length')
      // `fetch` would unpack it, and then neither the size nor the content is what is stored.
      const encoding = headers.get('content-encoding')
      if (length === null || (encoding !== null && encoding !== 'identity')) {
        throw new Error(
          `hino: s3Storage(): "${key}" is stored with a Content-Encoding or without a length, and ` +
            'is not read. A client with a signed upload URL can set that header.',
        )
      }
      return {
        stream: contentOf(key, headers.get('etag'), Number(length)),
        size: Number(length),
        contentType: headers.get('content-type') ?? 'application/octet-stream',
      }
    },

    async delete(key) {
      const answer = await send('DELETE', key)
      // S3 answers 204 for a file that is not there, and some stores say that it is not.
      if (answer.response.status === 404 && tag(answer.text, 'Code') === 'NoSuchKey') return
      done('delete', key, answer)
    },

    signDownload: (key, { expiresIn, filename }) =>
      sign('GET', key, expiresIn, { 'response-content-disposition': attachment(filename) }),

    async signUpload(key, { expiresIn, contentType, size }) {
      const headers = { 'content-type': contentType, 'content-length': String(size) }
      const url = await sign('PUT', key, expiresIn, {}, headers)
      // A browser sets the length itself, from the body, and does not let a page set it.
      return { url, method: 'PUT', headers: { 'content-type': contentType } }
    },
  }
}
