// Type tests for hinojs/upload. Checked by `tsc --noEmit`.
import { BodyLimit, Controller, createApp, type Input, Post } from 'hinojs'
import { uploadParts } from 'hinojs/upload'
import type { Context } from 'hono'

@Controller()
export class UploadController {
  @Post()
  @BodyLimit(false)
  async upload(_input: Input, c: Context) {
    for await (const part of uploadParts(c, { maxFileSize: 1, maxFiles: 1 })) {
      if (part.kind === 'field') {
        const value: string = part.value
        // @ts-expect-error: a field has no stream
        part.stream
        return value
      }
      const stream: ReadableStream<Uint8Array> = part.stream
      // @ts-expect-error: the client may send no name
      part.filename.length
      return stream
    }
    // @ts-expect-error: how large a file may be has to be said
    uploadParts(c, {})
    return undefined
  }
}

createApp({ bodyLimit: false })
// @ts-expect-error: a number of bytes, not a text
createApp({ bodyLimit: '1mb' })
