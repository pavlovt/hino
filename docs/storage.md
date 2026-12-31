# File storage

`Storage` of `hinojs/storage` keeps files by key: on the local disk, in an S3-compatible store,
or in memory for tests. It takes a stream without holding it in memory, gives one back, and for
S3 signs URLs with which a browser reads or writes the store without your application.

```ts
import { createApp, inject, Injectable } from 'hinojs'
import { diskStorage, Storage, storage } from 'hinojs/storage'

@Injectable()
class Reports {
  private files = inject(Storage)

  async save(id: string, csv: string) {
    await this.files.put(`reports/${id}.csv`, csv, { contentType: 'text/csv' })
  }
}

export const app = await createApp({
  providers: [Reports],
  plugins: [storage({ adapter: diskStorage('files') })],
})
```

## The calls

| | |
|---|---|
| `put(key, body, { contentType })` | Stores a file, in the place of the one with that key. `body` is a `ReadableStream` of bytes, a `Uint8Array` or a string (stored as UTF-8). The type is `application/octet-stream` without one |
| `get(key)` | `{ stream, size, contentType }`, or `undefined` when there is no file |
| `delete(key)` | Removes the file. It is no error that there is none |
| `signDownload(key, { expiresIn, filename })` | A URL that reads the file, saved under `filename` if you give one. `expiresIn` is in milliseconds. S3 only |
| `signUpload(key, { expiresIn, contentType, size })` | A URL, a method and headers that write it. S3 only |

There is no listing and no `exists`: what files you have is a matter for your database. Nor are
there reads of a range of a file, a `Cache-Control` or an `ETag` of your own.

**Read the stream of `get` to its end, or cancel it**: `await file.stream.cancel()`. Behind it
may be an open file or a connection.

When the source of a `put` fails, because a client went away or a file passed the limit of
`uploadParts()`, `put` fails with that error and nothing is stored. A file that had the key
stays as it was. `put` has no size limit of its own: give the upload one
([Uploads](uploads.md#limits)).

## Keys

A key is at most 200 characters of `a-z`, `A-Z`, `0-9`, `-`, `_` and `.`, in segments joined by
`/`, such as `users/kJ8mQz2X/avatar.png`. A capital counts as two of the 200. A segment does not
begin or end with a dot, and is not a device name of Windows (`con`, `nul`, `com1`, ..., in any
case). Anything else throws, in every adapter, so that what a test stores in memory can be stored
on a disk and in S3. `a` and `A` are two keys. MinIO and other stores that are built on a file
system may take them for one on a disk that does, as on Windows and macOS.

**Make the key in the application**, from `randomUUID()` or an id of your database, and keep
the name of the file, which is the client's and any text at all, as data.

Do not use a key that is also the folder of another, such as `report` beside `report/summary`.
S3 keeps both, and so do the adapters for memory and disk, but MinIO, versitygw and other
stores that are built on a file system refuse the second.

## From an upload

`uploadParts()` of [Uploads](uploads.md#large-files) gives each file of a form as a stream, which
goes into the store as it arrives:

```ts
import { randomUUID } from 'node:crypto'
import { BadRequestException, BodyLimit, Controller, inject, type Input, Post } from 'hinojs'
import { Storage } from 'hinojs/storage'
import { uploadParts } from 'hinojs/upload'
import type { Context } from 'hono'

@Controller('videos')
class VideoController {
  private files = inject(Storage)

  @Post()
  @BodyLimit(2 * 1024 ** 3)
  async add(_input: Input, c: Context) {
    for await (const part of uploadParts(c, { maxFileSize: 2 * 1024 ** 3 })) {
      if (part.kind !== 'file') continue
      const id = randomUUID()
      // The client's claim is any text, and `put` throws for one that is no header value.
      const contentType = /^video\/[\w.+-]{1,50}$/.test(part.contentType) ? part.contentType : undefined
      // With `await`, inside the loop: the next part is behind this one.
      await this.files.put(`videos/${id}`, part.stream, contentType ? { contentType } : {})
      return { id }
    }
    throw new BadRequestException('The form has no file')
  }
}
```

The type of a part is what the client says, and may be any text: `put` throws for one that is
not 1 to 255 printable ASCII characters, which would answer the client with a `500`. Take only
what looks like a type that you expect, as above, or check it and answer with a `400`.

## Sending files to people

The content type that is stored is what somebody said, for an upload the client. A file that
says `image/png` may be a page with a script, and a browser that opens it as a page of your site
gives that script the session of whoever looks. So:

```ts
import { Controller, Get, inject, type Input, NotFoundException } from 'hinojs'
import { Storage } from 'hinojs/storage'
import type { Context } from 'hono'
import { z } from 'zod'

const byId = { params: z.object({ id: z.uuid() }) }

@Controller('files')
class FileController {
  private files = inject(Storage)

  @Get(':id', byId)
  async download({ params }: Input<typeof byId>, c: Context) {
    const file = await this.files.get(`videos/${params.id}`)
    if (!file) throw new NotFoundException('No such file')
    return c.body(file.stream, 200, {
      'content-type': file.contentType,
      'content-length': String(file.size),
      'content-disposition': 'attachment',
      'x-content-type-options': 'nosniff',
    })
  }
}
```

- **`Content-Disposition: attachment`** makes the browser save the file and not open it. A
  picture in an `<img>` still shows.
- **`X-Content-Type-Options: nosniff`** stops the browser from guessing another type.
- **Serve what users store from another origin** than your application, when it has to open in
  the browser: a bucket, or a host of its own without your cookies.
- **Look at the content** before you trust a type ([Uploads](uploads.md#what-the-client-says-is-a-claim)).
- Check in the handler that the caller may have this file. A key that is hard to guess is not
  a permission.

## The disk

`diskStorage(folder)` keeps the files of one folder, which it makes when it stores the first.

- The folder belongs to the adapter. Its files are not plain copies: each begins with a line
  that holds the content type, such as `hino1 image/png`, and a file without it is an error.
  Their names are the keys with `+` for `/`, and `!a` for `A`. Do not serve the folder with a
  web server, and do not write into it.
- A file is written beside its place, flushed to the disk and renamed into it, so there is never
  half a file. On Linux and macOS the folder is flushed too. A process that is killed in the middle leaves a `.tmp-...` file, which no key
  reaches and which you may delete.
- A link in the folder is not followed.
- A file is opened when the first chunk of its stream is read: one that is replaced or deleted
  before that fails the stream. After it, a stream on Linux and macOS gives the file that it
  began with. Windows cannot replace a file that is open, and there a file that is replaced or
  deleted while it is read fails the stream.
- It is for one machine. With more than one instance, use a store that they share.

The `adapter` of `storage()` is made when the app is described, before any provider exists, so it cannot take its folder from
an injected setting. Read the settings before with [`parseConfig`](configuration.md#other-sources), or leave the plugin out
and provide `Storage` yourself:

```ts
import { createApp, createConfig, inject } from 'hinojs'
import { diskStorage, Storage } from 'hinojs/storage'
import { z } from 'zod'

const Env = createConfig(z.object({ FILES_DIR: z.string().default('files') }))

export const app = await createApp({
  providers: [{ provide: Storage, useFactory: () => new Storage(diskStorage(inject(Env).FILES_DIR)) }],
})
```

## S3 and what speaks like it

`s3Storage` is an entry of its own, `hinojs/storage/s3`, and needs `aws4fetch`:

```bash
pnpm add aws4fetch
```

```ts
import { createApp, parseConfig } from 'hinojs'
import { storage } from 'hinojs/storage'
import { s3Storage } from 'hinojs/storage/s3'
import { z } from 'zod'

const env = parseConfig(
  z.object({
    BUCKET_URL: z.url(),
    S3_REGION: z.string(),
    S3_ACCESS_KEY_ID: z.string(),
    S3_SECRET_ACCESS_KEY: z.string(),
  }),
  { name: 'environment' },
)

export const app = await createApp({
  plugins: [
    storage({
      adapter: s3Storage({
        url: env.BUCKET_URL,
        region: env.S3_REGION,
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      }),
    }),
  ],
})
```

`url` is the URL of the bucket, with the bucket in the host or in the path:
`https://my-bucket.s3.eu-central-1.amazonaws.com`,
`https://<account>.r2.cloudflarestorage.com/my-bucket` (region `auto`), or
`http://127.0.0.1:9000/my-bucket` for a server on your machine. The bucket must exist. The key
needs to read, write and delete objects and to abort multipart uploads. With `s3:ListBucket`
too, AWS answers `404` for a file that is not there; without it `403`, and `get` then throws.

A `url` with `http://` is for a server on your machine: `localhost`, a name that ends in
`.localhost`, `127.0.0.1` or `[::1]`. With another host the app does not start, since files and
signed URLs could be read on their way. For a store in a network of your own, such as
`http://minio:9000/my-bucket` between the containers of a Docker Compose file, say
`allowHttp: true`.

On Cloudflare Workers, `r2Storage()` uses the bucket's binding without keys: see [Cloudflare Workers](cloudflare.md#files).

- A stream of more than 8 MiB is sent as a multipart upload, one part at a time from one
  buffer, so what an upload holds does not grow with the file. The largest file is 78 GiB.
- **Limit how many large uploads run at once.** Each adds about 30 MiB to the process: in a test
  with files of 200 MiB it held about 195 MiB at its peak with one upload, 260 to 310 with four
  and 450 with ten, from 80 before. A rate limit or a queue of your own keeps that in bounds.
- A request whose connection breaks, or that the store answers with `429` or `5xx`, is sent
  again, three times at most. An error inside a `200`, with which S3 can answer the end of a
  multipart upload, counts as a `5xx`. A source stream is read once: the bytes of the part are what is
  sent again.
- A store that is silent for 30 seconds, before it answers or between two pieces of a file that is
  read, has its request given up and, but for a file that is half read, sent again. `timeout` sets
  another number of milliseconds. How far an upload has come cannot be seen, so a request with a
  body is given a second more for each 32 KB: a full part has about 4 minutes and 50 seconds. The
  end of a multipart upload has the 5 minutes that `fetch` allows, since a store may take long to
  put a large file together. How slowly you read a file does not count.
- When the answer to the end of a multipart upload is lost, the adapter asks for the file and
  compares its size and `ETag`. If that does not settle it, `put` fails with "it is not known
  whether the file was stored": look with `get` before you send it again. A bucket that
  encrypts with a key of KMS can give other `ETag`s, and there a lost answer ends so.
- An upload that fails is aborted, so that no parts are left. A process that is killed cannot do
  that: give the bucket a lifecycle rule that aborts incomplete multipart uploads.
- `get` asks the store about the file (`HEAD`, or a `GET` where that is refused), and for its content at the first read of the
  stream, so that a `HEAD` request or a look at the size holds no connection. A file that is
  replaced in between fails the stream.
- The credentials are the ones you give. They are not read from the profile or the role of the
  machine, and temporary ones (`sessionToken`) are not renewed.
- Errors name the status and the code of the store, not the URL or the credentials.
- A file that another program stored with a `Content-Encoding` is not read, since `fetch` would
  unpack it.

## Signed URLs

A signed URL is the store's own URL with a signature and an end. Whoever has it can do what
it says until then, so give it only to someone who may, keep `expiresIn` short, and do not log
it. It is in milliseconds, as other times in Hino are: at least 1000, at most seven days, and
cut to whole seconds.

A download is answered as `Content-Disposition: attachment`, with `filename` as the name under
which the browser saves it. It may be any text, such as the name of an upload: what does not fit
in a header is encoded (RFC 6266), and control characters, slashes and the characters that turn the
direction of a text, which can make `.exe` look like `.pdf`, become `_`.

```ts
import { inject, Injectable } from 'hinojs'
import { Storage } from 'hinojs/storage'

@Injectable()
class Links {
  private files = inject(Storage)

  download = (id: string, filename: string) =>
    this.files.signDownload(`videos/${id}`, { expiresIn: 60_000, filename })
}
```

An upload goes from the browser straight to the store. The browser says what it wants to send,
and the application decides whether it may, makes the key and signs:

```ts
import { randomUUID } from 'node:crypto'
import { Controller, inject, type Input, Post } from 'hinojs'
import { Storage } from 'hinojs/storage'
import { z } from 'zod'

const wanted = {
  body: z.object({
    type: z.enum(['image/png', 'image/jpeg']),
    size: z.number().int().min(1).max(5 * 1024 * 1024),
  }),
}

@Controller('avatars')
class AvatarController {
  private files = inject(Storage)

  @Post('upload-url', wanted)
  async upload({ body }: Input<typeof wanted>) {
    const id = randomUUID()
    const target = await this.files.signUpload(`avatars/${id}`, {
      expiresIn: 60_000,
      contentType: body.type,
      size: body.size,
    })
    return { id, ...target }
  }
}
```

In the browser, `file` being the `File` that was chosen:

```ts no-check
const { url, method, headers } = await askForUploadUrl({ type: file.type, size: file.size })
await fetch(url, { method, headers, body: file })
```

The bucket needs a CORS rule that allows `PUT` with `Content-Type` from your origin.

**What the store enforces**, because it is signed: the bucket and the key, the method, the end,
the exact size in bytes and the content type.

**What it does not:**

- That the content is what the type says.
- That the URL is used once. Until it expires it can be used again, and it replaces what has the
  key. Sign a new key for each upload, and keep `expiresIn` short.
- The headers that the signature does not name. A client can add `Content-Encoding` (`get` then
  refuses the file) or `Cache-Control`, which the store keeps. Headers that begin with `x-amz-`
  are refused unless they are signed: by AWS, as its documentation says, and by the servers that this
  is tested with. It was not tried on AWS S3 or on the S3 endpoint of Cloudflare R2.
- That an upload happened at all. Ask before you rely on it:

```ts
import type { Storage } from 'hinojs/storage'

async function uploaded(files: Storage, id: string) {
  const file = await files.get(`avatars/${id}`)
  await file?.stream.cancel()
  return file !== undefined
}
```

`memoryStorage()` and `diskStorage()` have no store that a browser could reach, and both
methods throw. Send the file through a route of your application there, or develop against an
S3-compatible server.

## Testing

Put the adapter in a token or an option of your application, and give a test `memoryStorage()`
or a folder of its own. Code that signs needs a fake: `Storage` is a provider, and
`createTestApp` can replace it.

```ts
import { memoryStorage, Storage } from 'hinojs/storage'
import { createTestApp } from 'hinojs/testing'

class FakeSigning extends Storage {
  override async signDownload(key: string) {
    return `https://files.test/${key}`
  }
}

const app = await createTestApp({
  overrides: [{ provide: Storage, useValue: new FakeSigning(memoryStorage()) }],
})
```

## A store of your own

An adapter is three methods, `put`, `get` and `delete`, and two that it may leave out,
`signDownload` and `signUpload` (`StorageAdapter`). The last argument of `put` is
`{ contentType }`. `Storage` checks the key and the options
before it calls one; `diskStorage()` and `s3Storage()` check the key once more, for code that calls
them itself. `put` stores all of the body or nothing.

## Example

[examples/storage](../examples/storage/app.ts): an upload streamed into a folder, given back as
a download and removed.
