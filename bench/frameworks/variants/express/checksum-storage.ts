import type { StorageEngine } from 'multer'
import { Checksum } from '../../shared/checksum.js'

declare global {
  namespace Express {
    namespace Multer {
      interface File {
        sum?: Checksum
      }
    }
  }
}

/** Multer's way to handle a file as it comes: a storage engine, which gets the stream. */
export const checksumStorage: StorageEngine = {
  _handleFile(_req, file, done) {
    const sum = new Checksum()
    file.stream.on('data', (chunk: Buffer) => sum.add(chunk))
    file.stream.on('error', done)
    file.stream.on('end', () => done(null, { sum }))
  },
  _removeFile(_req, _file, done) {
    done(null) // nothing was kept
  },
}
