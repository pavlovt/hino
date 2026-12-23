// A body that is a form, in the client and in the OpenAPI document. The server has read forms
// since the start: these are the two places that did not know.

import { Controller, createApp, type Input, Post, Put } from 'hinojs'
import { createClient } from 'hinojs/client'
import { createClientManifest } from 'hinojs/client/manifest'
import { createOpenApiDocument } from 'hinojs/openapi'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'

const upload = {
  body: z.object({
    title: z.string(),
    pages: z.coerce.number().optional(),
    file: z.file(),
  }),
}
const gallery = { body: z.object({ album: z.string(), photos: z.array(z.file()) }) }
const note = { body: z.object({ text: z.string(), tags: z.array(z.string()).or(z.string()).optional() }) }
const rename = { body: z.object({ name: z.string() }).optional() }

@Controller('documents')
class DocumentController {
  @Post('', upload)
  async add({ body }: Input<typeof upload>) {
    return {
      title: body.title,
      pages: body.pages ?? null,
      name: body.file.name,
      text: await body.file.text(),
    }
  }

  @Post('gallery', gallery)
  gallery({ body }: Input<typeof gallery>) {
    return { album: body.album, names: body.photos.map((photo) => photo.name) }
  }

  @Post('notes', note)
  note({ body }: Input<typeof note>, c: { req: { header(name: string): string | undefined } }) {
    return { ...body, type: c.req.header('content-type')?.split(';')[0] }
  }

  @Put('name', rename)
  rename({ body }: Input<typeof rename>) {
    return { name: body?.name ?? 'untitled' }
  }
}

async function build() {
  const app = await createApp({ controllers: [DocumentController], logger: false })
  const manifest = createClientManifest(app, { documents: DocumentController })
  const client = createClient<{ documents: typeof DocumentController }>(manifest, {
    // A default that a form must not be sent with.
    headers: { 'content-type': 'application/json' },
    fetch: (url, init) => app.request(url, init),
  })
  return { app, client }
}

const file = (text: string, name: string) => new File([text], name, { type: 'text/plain' })

describe('the client', () => {
  test('a body with a file in it is sent as a form', async () => {
    const { client } = await build()
    expect(
      await client.documents.add({ body: { title: 'Plan', pages: 3, file: file('hello', 'plan.txt') } }),
    ).toEqual({ title: 'Plan', pages: 3, name: 'plan.txt', text: 'hello' })
    // A field that is not given is not sent as the word "undefined".
    expect(
      await client.documents.add({ body: { title: 'Plan', pages: undefined, file: file('x', 'a.txt') } }),
    ).toMatchObject({ pages: null })
    // A list of files is one field, several times.
    expect(
      await client.documents.gallery({
        body: { album: 'Trip', photos: [file('1', 'one.png'), file('2', 'two.png')] },
      }),
    ).toEqual({ album: 'Trip', names: ['one.png', 'two.png'] })
  })

  test('a FormData and a URLSearchParams are sent as they are', async () => {
    const { client } = await build()
    const form = new FormData()
    form.append('title', 'Plan')
    form.append('file', file('hello', 'plan.txt'))
    expect(await client.documents.add({ body: form })).toMatchObject({ title: 'Plan', text: 'hello' })

    const fields = new URLSearchParams([
      ['text', 'Buy milk'],
      ['tags', 'home'],
      ['tags', 'today'],
    ])
    expect(await client.documents.note({ body: fields })).toEqual({
      text: 'Buy milk',
      tags: ['home', 'today'],
      type: 'application/x-www-form-urlencoded',
    })
  })

  test('a body without a file is JSON, as before', async () => {
    const { client } = await build()
    expect(await client.documents.note({ body: { text: 'Buy milk', tags: ['home'] } })).toEqual({
      text: 'Buy milk',
      tags: ['home'],
      type: 'application/json',
    })
  })
})

describe('the OpenAPI document', () => {
  test('a body with a file is multipart/form-data, and a body that may be left out is not required', async () => {
    const { app } = await build()
    const document = createOpenApiDocument(app, { info: { title: 't', version: '1' } }) as unknown as {
      paths: Record<
        string,
        Record<string, { requestBody: { required: boolean; content: Record<string, { schema: any }> } }>
      >
    }
    const bodyOf = (path: string, method = 'post') => document.paths[path]![method]!.requestBody

    const add = bodyOf('/documents')
    expect(Object.keys(add.content)).toEqual(['multipart/form-data'])
    expect(add.required).toBe(true)
    expect(add.content['multipart/form-data']!.schema.properties.file).toMatchObject({
      type: 'string',
      format: 'binary',
    })
    expect(Object.keys(bodyOf('/documents/gallery').content)).toEqual(['multipart/form-data'])

    expect(Object.keys(bodyOf('/documents/notes').content)).toEqual(['application/json'])
    expect(bodyOf('/documents/notes').required).toBe(true)
    expect(bodyOf('/documents/name', 'put').required).toBe(false)
  })
})
