// A body that is a form, in the client and in the OpenAPI document. The server has read forms
// since the start: these are the two places that did not know.

import { Validator } from '@seriousme/openapi-schema-validator'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { Controller, createApp, type Input, Post, Put } from 'hinojs'
import { createClient } from 'hinojs/client'
import { createClientManifest } from 'hinojs/client/manifest'
import { ApiBody, createOpenApiDocument } from 'hinojs/openapi'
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

/** A form as a browser writes it, which `fetch` does not: an empty file input has a file name. */
const browserForm = (...parts: Array<[name: string, value: string, filename?: string, type?: string]>) => ({
  method: 'POST',
  headers: { 'content-type': 'multipart/form-data; boundary=form' },
  body: `${parts
    .map(
      ([name, value, filename, type]) =>
        `--form\r\nContent-Disposition: form-data; name="${name}"${
          filename === undefined
            ? ''
            : `; filename="${filename}"\r\nContent-Type: ${type ?? 'application/octet-stream'}`
        }\r\n\r\n${value}\r\n`,
    )
    .join('')}--form--\r\n`,
})

describe('rules for files in the body schema', () => {
  const profile = {
    body: z.object({
      name: z.string().min(2),
      born: z.coerce.date().optional(),
      avatar: z.file().max(10, 'Too large').mime(['image/png', 'image/jpeg'], 'Not an image'),
      cover: z.file().optional(),
      photos: z.array(z.file().max(5, 'Too large')).max(2).default([]),
      tags: z.array(z.string()).optional(),
      'tags[]': z.array(z.string()).optional(),
    }),
  }
  @Controller('profiles')
  class ProfileController {
    @Post('', profile)
    set({ body }: Input<typeof profile>) {
      return {
        ...body,
        avatar: body.avatar.name,
        cover: body.cover?.name ?? null,
        photos: body.photos.map((photo) => photo.name),
      }
    }
  }
  const start = async () => {
    const app = await createApp({ controllers: [ProfileController], logger: false })
    const errors = async (init: RequestInit) => {
      const response = await app.request('/profiles', init)
      const { errors = [] } = (await response.json()) as { errors?: Array<{ path: string; message: string }> }
      return [response.status, ...errors.map((error) => `${error.path}: ${error.message}`)]
    }
    return { app, errors }
  }
  const avatar: [string, string, string, string] = ['avatar', 'png', 'me.png', 'image/png']

  test('a single file, one or several under one name, and fields beside them', async () => {
    const { app } = await start()
    const send = async (...parts: Parameters<typeof browserForm>) =>
      (await app.request('/profiles', browserForm(['name', 'Ada'], avatar, ...parts))).json()
    expect(await send()).toEqual({ name: 'Ada', avatar: 'me.png', cover: null, photos: [] })
    expect(await send(['photos', '1', 'one.png'], ['tags[]', 'a'], ['born', '1815-12-10'])).toEqual({
      name: 'Ada',
      born: '1815-12-10T00:00:00.000Z',
      avatar: 'me.png',
      cover: null,
      // One file of a list is a list. One text is, when the name of its field says so.
      photos: ['one.png'],
      'tags[]': ['a'],
    })
    expect(await send(['photos', '1', 'one.png'], ['photos', '2', 'two.png'])).toMatchObject({
      photos: ['one.png', 'two.png'],
    })
  })

  test('one text is left to the schema, which may make the list itself', async () => {
    const split = (value: unknown) => (typeof value === 'string' ? value.split(',') : value)
    const parse = (value: unknown) => (typeof value === 'string' ? JSON.parse(value) : value)
    const schemas = {
      body: z.object({
        tags: z.preprocess(split, z.array(z.string())),
        points: z.preprocess(parse, z.array(z.object({ x: z.number() }))),
        files: z.array(z.file()),
      }),
    }
    @Controller('lists')
    class ListController {
      @Post('', schemas)
      add({ body }: Input<typeof schemas>) {
        return { ...body, files: body.files.length }
      }
    }
    const app = await createApp({ controllers: [ListController], logger: false })
    const form = browserForm(['tags', 'a,b'], ['points', '[{"x":1},{"x":2}]'], ['files', '1', 'one.png'])
    expect(await (await app.request('/lists', form)).json()).toEqual({
      tags: ['a', 'b'],
      points: [{ x: 1 }, { x: 2 }],
      files: 1,
    })
  })

  test('a file input that was left empty is no file', async () => {
    const { app, errors } = await start()
    const empty = (name: string): [string, string, string] => [name, '', '']
    const response = await app.request(
      '/profiles',
      browserForm(['name', 'Ada'], avatar, empty('cover'), empty('photos')),
    )
    expect(await response.json()).toMatchObject({ cover: null, photos: [] })
    expect(await errors(browserForm(['name', 'Ada'], empty('avatar')))).toEqual([
      400,
      expect.stringMatching(/^avatar: /),
    ])
    // A file with a name and nothing in it is a file.
    expect(
      await (
        await app.request('/profiles', browserForm(['name', 'Ada'], avatar, ['cover', '', 'a.txt']))
      ).json(),
    ).toMatchObject({ cover: 'a.txt' })
  })

  test('a 400 names each field, and the file in a list', async () => {
    const { errors } = await start()
    expect(await errors(browserForm(['name', 'Ada']))).toEqual([400, expect.stringMatching(/^avatar: /)])
    expect(
      await errors(
        browserForm(
          ['name', 'A'],
          ['avatar', 'x'.repeat(11), 'me.txt', 'text/plain'],
          ['photos', '1', 'one.png'],
          ['photos', '123456', 'two.png'],
        ),
      ),
    ).toEqual([
      400,
      expect.stringMatching(/^name: /),
      'avatar: Too large',
      'avatar: Not an image',
      'photos.1: Too large',
    ])
    expect(await errors(browserForm(['name', 'Ada'], ['avatar', 'just text']))).toEqual([
      400,
      expect.stringMatching(/^avatar: /),
    ])
  })

  test('a library that makes no JSON Schema gets the fields as the form has them', async () => {
    const check = (value: unknown): StandardSchemaV1.Result<{ file: File }> => {
      const { file } = value as { file?: unknown }
      if (!(file instanceof File)) return { issues: [{ message: 'A file, please', path: ['file'] }] }
      return file.size > 3
        ? { issues: [{ message: 'Too large', path: [{ key: 'file' }] }] }
        : { value: { file } }
    }
    const own: StandardSchemaV1<{ file: File }> = {
      '~standard': { version: 1, vendor: 'own', validate: check },
    }
    const schemas = { body: own }
    @Controller('own')
    class OwnController {
      @Post('', schemas)
      add({ body }: Input<typeof schemas>) {
        return { name: body.file.name }
      }
    }
    const app = await createApp({ controllers: [OwnController], logger: false })
    const send = async (content: string, name: string) =>
      (await app.request('/own', browserForm(['file', content, name]))).json()
    expect(await send('123', 'a')).toEqual({ name: 'a' })
    expect(await send('1234', 'a')).toMatchObject({ errors: [{ path: 'file', message: 'Too large' }] })
    expect(await send('', '')).toMatchObject({ errors: [{ path: 'file', message: 'A file, please' }] })
  })

  test('the typed client sends such a form, dates included', async () => {
    const { app } = await start()
    const manifest = createClientManifest(app, { profiles: ProfileController })
    const client = createClient<{ profiles: typeof ProfileController }>(manifest, {
      fetch: (url, init) => app.request(url, init),
    })
    const image = new File(['png'], 'me.png', { type: 'image/png' })
    const born = new Date('1815-12-10')
    expect(
      await client.profiles.set({
        body: { name: 'Ada', avatar: image, photos: [image], born, tags: ['a', 'b'] },
      }),
    ).toEqual({
      name: 'Ada',
      avatar: 'me.png',
      cover: null,
      photos: ['me.png'],
      born: born.toISOString(),
      tags: ['a', 'b'],
    })
    await expect(
      client.profiles.set({ body: { name: 'Ada', avatar: file('x', 'a.txt') } }),
    ).rejects.toMatchObject({
      status: 400,
      problem: { errors: [{ path: 'avatar', message: 'Not an image' }] },
    })
  })
})

describe('the OpenAPI document', () => {
  test('has the limits and the types of each file, and the body of a route that reads it by itself', async () => {
    const png = z.file().max(1000).mime('image/png')
    const files = {
      body: z.object({
        one: z.file().min(1).max(10).mime(['image/png', 'image/jpeg']),
        list: z.array(png).max(3),
        either: png.or(z.array(png)),
        any: z.file().nullable(),
        text: z.string(),
      }),
    }
    const either = { body: z.object({ file: z.file().or(z.array(z.file())) }) }
    @Controller()
    class FileController {
      @Post('files', files)
      files() {}

      @Post('either', either)
      either() {}

      @Post('large')
      @ApiBody({ description: 'A video', schema: z.object({ video: z.file().mime('video/mp4') }) })
      large() {}

      @Post('csv')
      @ApiBody({ contentType: 'text/csv', schema: { type: 'string' }, required: false })
      csv() {}
    }
    const app = await createApp({ controllers: [FileController], logger: false })
    const document = createOpenApiDocument(app, { info: { title: 't', version: '1' } })
    const result = await new Validator().validate(
      structuredClone(document) as unknown as Record<string, unknown>,
    )
    expect(result.errors).toBeUndefined()
    const bodyOf = (path: string) => document.paths[path]!.post!.requestBody as any

    const form = bodyOf('/files').content['multipart/form-data']
    expect(form.schema.properties).toMatchObject({
      one: { type: 'string', format: 'binary', minLength: 1, maxLength: 10 },
      list: { type: 'array', maxItems: 3, items: { format: 'binary', maxLength: 1000 } },
    })
    expect(form.encoding).toEqual({
      one: { contentType: 'image/png, image/jpeg' },
      list: { contentType: 'image/png' },
      either: { contentType: 'image/png' },
    })
    expect(Object.keys(bodyOf('/either').content)).toEqual(['multipart/form-data'])

    expect(bodyOf('/large')).toMatchObject({
      description: 'A video',
      required: true,
      content: { 'multipart/form-data': { encoding: { video: { contentType: 'video/mp4' } } } },
    })
    expect(bodyOf('/csv')).toEqual({
      required: false,
      content: { 'text/csv': { schema: { type: 'string' } } },
    })
  })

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
