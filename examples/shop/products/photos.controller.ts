import { randomUUID } from 'node:crypto'
import {
  BadRequestException,
  BodyLimit,
  Controller,
  Get,
  HttpCode,
  type Input,
  inject,
  NotFoundException,
  Public,
  Put,
} from 'hinojs'
import { Storage } from 'hinojs/storage'
import type { Context } from 'hono'
import { z } from 'zod'
import { Permission } from '../access.js'
import { byId } from '../validation.js'
import { ProductService } from './products.service.js'

const MiB = 1024 * 1024
const upload = { ...byId, body: z.object({ photo: z.file().max(2 * MiB, 'At most 2 MB') }) }

/** The type by the first bytes. What the client says it is may be anything, a page with a script too. */
export function pictureType(bytes: Uint8Array): string | undefined {
  const start = Buffer.from(bytes.subarray(0, 12)).toString('latin1')
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp'
}

@Controller('products')
export class PhotoController {
  private products = inject(ProductService)
  private files = inject(Storage)

  @Permission('product', 'manage')
  @Put(':id/photo', upload)
  @BodyLimit(2 * MiB + 100_000) // the photo, and a little for the form around it
  @HttpCode(204)
  async store({ params, body }: Input<typeof upload>) {
    const bytes = new Uint8Array(await body.photo.arrayBuffer())
    const contentType = pictureType(bytes)
    if (!contentType) throw new BadRequestException('Not a PNG, JPEG or WebP picture')

    const { photo: old } = await this.products.getById(params.id)
    // A new key each time, so nobody sees half of a photo or the row of one with the file of another.
    const key = `products/${params.id}/${randomUUID()}`
    await this.files.put(key, bytes, { contentType })
    await this.products.change(params.id, { photo: key })
    if (old) await this.files.delete(old)
  }

  @Public()
  @Get(':id/photo', byId)
  async show({ params }: Input<typeof byId>, c: Context) {
    const { photo } = await this.products.show(params.id)
    const file = photo && (await this.files.get(photo))
    if (!file) throw new NotFoundException('No such photo')
    return c.body(file.stream, 200, {
      'content-type': file.contentType,
      'content-length': String(file.size),
      'cache-control': 'public, max-age=300',
      // An <img> shows it all the same. Opened by itself it is saved, and not run as a page of this site.
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff',
    })
  }
}
