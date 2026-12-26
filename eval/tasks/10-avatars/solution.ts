import { randomUUID } from 'node:crypto'
import {
  BadRequestException,
  BodyLimit,
  Controller,
  createApp,
  Get,
  type Input,
  NotFoundException,
  Post,
} from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'

const MiB = 1024 * 1024
const upload = {
  body: z.object({
    name: z.string().min(1),
    picture: z
      .file()
      .max(2 * MiB)
      .mime(['image/png', 'image/jpeg']),
  }),
}
const one = { params: z.object({ id: z.string() }) }

function typeOf(bytes: Buffer): string | undefined {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg'
  return undefined
}

@Controller('avatars')
class AvatarController {
  private pictures = new Map<string, { type: string; bytes: Buffer }>()

  @Post('', upload)
  @BodyLimit(3 * MiB) // the whole form; without it 1 MiB is the most
  async add({ body }: Input<typeof upload>) {
    const bytes = Buffer.from(await body.picture.arrayBuffer())
    const type = typeOf(bytes)
    if (!type) throw new BadRequestException('The content is neither a PNG nor a JPEG')
    const id = randomUUID()
    this.pictures.set(id, { type, bytes })
    return { id, name: body.name, type, size: bytes.length }
  }

  @Get(':id', one)
  get({ params }: Input<typeof one>, c: Context) {
    const picture = this.pictures.get(params.id)
    if (!picture) throw new NotFoundException('No such picture')
    return c.body(new Uint8Array(picture.bytes), 200, {
      'content-type': picture.type,
      'x-content-type-options': 'nosniff',
    })
  }
}

export async function build() {
  return createApp({ controllers: [AvatarController] })
}
