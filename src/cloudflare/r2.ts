import { partsOf, type StorageAdapter } from '../storage/storage.js'

interface R2Metadata {
  httpMetadata: { contentType: string }
}

/** The binding of an R2 bucket, as far as {@link r2Storage} uses it. The one of `wrangler types` fits. */
export interface R2BucketBinding {
  put(key: string, value: Uint8Array, options: R2Metadata): PromiseLike<unknown>
  get(key: string): PromiseLike<{
    readonly body: unknown
    readonly size: number
    readonly httpMetadata?: { readonly contentType?: string }
  } | null>
  delete(key: string): PromiseLike<void>
  createMultipartUpload(
    key: string,
    options: R2Metadata,
  ): PromiseLike<{
    uploadPart(number: number, value: Uint8Array): PromiseLike<{ partNumber: number; etag: string }>
    complete(parts: Array<{ partNumber: number; etag: string }>): PromiseLike<unknown>
    abort(): PromiseLike<void>
  }>
}

/** A part is in memory, of which an isolate has 128 MB. R2 takes 5 MiB at least. */
const PART = 8 * 1024 * 1024
const MAX_PARTS = 10_000

/** How often a call is made again. What it stores is the same each time. */
const RETRIES = 3

async function retried<T>(call: () => PromiseLike<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call()
    } catch (error) {
      if (attempt === RETRIES) throw error
    }
    await new Promise((done) => setTimeout(done, Math.random() * 100 * 2 ** attempt))
  }
}

/**
 * Keeps files in a bucket of Cloudflare R2, through the binding of the Worker and so without any keys:
 *
 * ```ts
 * createWorker((env) => ({ plugins: [storage({ adapter: r2Storage(env.FILES) })] }))
 * ```
 *
 * A binding cannot sign a URL, so `signDownload` and `signUpload` throw. For those take `s3Storage` with
 * the S3 address of R2 and its keys. Both can use one bucket.
 */
export function r2Storage(bucket: R2BucketBinding): StorageAdapter {
  if (typeof (bucket as R2BucketBinding | undefined)?.createMultipartUpload !== 'function') {
    throw new Error(
      'hino: r2Storage() needs the binding of an R2 bucket, such as `env.FILES`, from `r2_buckets` in the ' +
        'configuration of wrangler.',
    )
  }
  return {
    async put(key, body, { contentType }) {
      const options = { httpMetadata: { contentType } }
      if (body instanceof Uint8Array) {
        await retried(() => bucket.put(key, body, options))
        return
      }
      // R2 takes a stream only when its length is known, and that of an upload is not.
      const parts = partsOf(body, PART)
      try {
        let { bytes, last } = (await parts.next()).value!
        if (last) {
          await retried(() => bucket.put(key, bytes, options))
          return
        }
        const upload = await bucket.createMultipartUpload(key, options)
        try {
          const uploaded: Array<{ partNumber: number; etag: string }> = []
          for (;;) {
            if (uploaded.length === MAX_PARTS) {
              throw new Error(
                `hino: r2Storage(): "${key}" is larger than ${MAX_PARTS} parts of ${PART} bytes`,
              )
            }
            const part = bytes
            uploaded.push(await retried(() => upload.uploadPart(uploaded.length + 1, part)))
            if (last) break
            ;({ bytes, last } = (await parts.next()).value!)
          }
          await upload.complete(uploaded)
        } catch (error) {
          // What was sent is paid for until then. R2 itself gives an upload up after 7 days.
          await Promise.resolve(upload.abort()).catch(() => {})
          throw error
        }
      } finally {
        // Cancels the stream when storing failed before its end.
        await parts.return()
      }
    },

    async get(key) {
      const file = await bucket.get(key)
      if (!file) return undefined
      return {
        stream: file.body as ReadableStream<Uint8Array>,
        size: file.size,
        contentType: file.httpMetadata?.contentType ?? 'application/octet-stream',
      }
    },

    async delete(key) {
      await bucket.delete(key)
    },
  }
}
