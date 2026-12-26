import { crc32 } from 'node:zlib'

/** What `POST /files` answers. The checksum shows that the whole file was read; CRC32 costs little. */
export class Checksum {
  #size = 0
  #crc32 = 0

  add(chunk: Uint8Array): void {
    this.#size += chunk.byteLength
    this.#crc32 = crc32(chunk, this.#crc32)
  }

  of(name: string) {
    return { name, size: this.#size, crc32: this.#crc32 }
  }
}
