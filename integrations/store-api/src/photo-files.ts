// The files of the photos that an admin has uploaded.
import { Injectable, inject } from 'hinojs'
import { Storage } from 'hinojs/storage'
import { PREFIX } from './config.js'

export interface Picture {
  type: 'image/png' | 'image/jpeg'
  width: number
  height: number
}

/**
 * What a file is, by its content: the name and the type that the client sends are claims. Undefined for all
 * but PNG and JPEG. SVG is left out, since it can hold scripts.
 */
export function pictureOf(content: Uint8Array): Picture | undefined {
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength)
  const found = pngSize(bytes) ?? jpegSize(bytes)
  return found && found.width > 0 && found.height > 0 ? found : undefined
}

function pngSize(bytes: Buffer): Picture | undefined {
  if (bytes.length < 24 || bytes.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') return undefined
  return { type: 'image/png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

/** The size is in the first "start of frame". Each segment in front of it says how long it is. */
function jpegSize(bytes: Buffer): Picture | undefined {
  if (bytes.toString('latin1', 0, 3) !== '\xff\xd8\xff') return undefined
  let at = 2
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]!
    // C4, C8 and CC are in the same range and are no frames.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { type: 'image/jpeg', height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) }
    }
    // A marker may have more than one FF in front of it.
    at += marker === 0xff ? 1 : 2 + bytes.readUInt16BE(at + 2)
  }
  return undefined
}

const keyOf = (id: string) => `photos/${id}`

@Injectable()
export class PhotoFiles {
  private storage = inject(Storage)

  put = (id: string, content: Uint8Array, contentType: string) =>
    this.storage.put(keyOf(id), content, { contentType })
  get = (id: string) => this.storage.get(keyOf(id))
  delete = (id: string) => this.storage.delete(keyOf(id))
  /** For `Photo.url`: an address on the site of the store. */
  url = (id: string) => `/${PREFIX}/photos/${id}`
}
