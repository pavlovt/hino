import type { Plugin } from '../app.js'
import { Storage, type StorageAdapter } from './storage.js'

export { diskStorage } from './disk.js'
export { memoryStorage } from './memory.js'
export {
  type PutOptions,
  type SignDownloadOptions,
  type SignedUpload,
  type SignUploadOptions,
  Storage,
  type StorageAdapter,
  type StorageBody,
  type StoredFile,
} from './storage.js'

export interface StorageOptions {
  /**
   * Where the files are kept: `diskStorage(folder)`, `s3Storage(options)` of
   * `hinojs/storage/s3`, or `memoryStorage()` in a test. There is no default, so that no
   * application keeps its files in memory without saying so.
   */
  adapter: StorageAdapter
}

/** Enables `Storage`: `createApp({ plugins: [storage({ adapter: diskStorage('files') })] })`. */
export function storage(options: StorageOptions): Plugin {
  return {
    name: 'storage',
    providers: [{ provide: Storage, useFactory: () => new Storage(options.adapter) }],
  }
}
