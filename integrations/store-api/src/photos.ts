// The two plain routes beside the endpoint: a photo comes in, and is sent to browsers.
import {
  BadRequestException,
  BodyLimit,
  Controller,
  Get,
  type Input,
  inject,
  NotFoundException,
  Post,
  Public,
  Roles,
  UseGuards,
} from 'hinojs'
import { RolesGuard } from 'hinojs/auth'
import { uploadParts } from 'hinojs/upload'
import type { Context } from 'hono'
import { z } from 'zod'
import { AdminService } from './admin.js'
import { PhotoFiles } from './photo-files.js'

const MiB = 1024 * 1024
const byId = { params: z.object({ id: z.uuid() }) }

@Controller()
export class PhotoController {
  private admin = inject(AdminService)
  private files = inject(PhotoFiles)

  /** A form with `alt`, what the photo shows, and behind it `photo`, a PNG or a JPEG of 5 MB at most. */
  @Post('products/:id/photos', byId)
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @BodyLimit(6 * MiB) // the file and the rest of the form
  async add({ params }: Input<typeof byId>, c: Context) {
    let alt = ''
    for await (const part of uploadParts(c, { maxFileSize: 5 * MiB, maxFiles: 1, maxFieldSize: 1024 })) {
      if (part.kind === 'field') {
        if (part.name === 'alt') alt = part.value
      } else if (part.name === 'photo') {
        // Small enough for the memory, and its size in pixels has to be read before it is stored.
        const content = new Uint8Array(await new Response(part.stream).arrayBuffer())
        return await this.admin.addPhoto(params.id, alt, content)
      }
    }
    throw new BadRequestException('The form has no file in the field "photo"')
  }

  /** For everybody: an `<img>` on the page of a product. */
  @Get('photos/:id', byId)
  @Public()
  async get({ params }: Input<typeof byId>, c: Context) {
    const file = await this.files.get(params.id)
    if (!file) throw new NotFoundException('No such photo')
    return c.body(file.stream, 200, {
      'content-type': file.contentType,
      'content-length': String(file.size),
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff',
      // Another photo has another id.
      'cache-control': 'public, max-age=31536000, immutable',
    })
  }
}
