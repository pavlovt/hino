import { chunksOf, type StorageAdapter } from './storage.js'

/** Keeps files in the memory of this process: for tests. They are gone when it ends. */
export function memoryStorage(): StorageAdapter {
  const files = new Map<string, { bytes: Uint8Array; contentType: string }>()
  return {
    async put(key, body, { contentType }) {
      const chunks: Uint8Array[] = []
      // A copy: the caller may write into its array again.
      for await (const chunk of chunksOf(body)) chunks.push(new Uint8Array(chunk))
      files.set(key, { bytes: new Uint8Array(Buffer.concat(chunks)), contentType })
    },
    async get(key) {
      const file = files.get(key)
      if (!file) return undefined
      const { bytes, contentType } = file
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          if (bytes.length > 0) controller.enqueue(bytes.slice())
          controller.close()
        },
      })
      return { stream, size: bytes.length, contentType }
    },
    async delete(key) {
      files.delete(key)
    },
  }
}
