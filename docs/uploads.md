# Uploads

A small file is a field of the route's `body` schema, checked like any other field. A large
one is read in the handler as it arrives, with `uploadParts()` of `hinojs/upload`, and is never
held in memory. The routes of controllers take a body of 1 MiB at most, unless you say otherwise.

| | `z.file()` in the `body` schema | `uploadParts(c, limits)` |
|---|---|---|
| For | avatars, documents, some megabytes | videos, imports, backups |
| In memory | the whole form | some chunks |
| The handler runs | when the form has come and is valid | at once, while the form is arriving |
| Checks | the schema: a `400` that names the field | limits: a `413` that names the field. The rest is yours |

A file that a browser can send straight to a store such as S3 needs neither: give the browser
a signed URL ([File storage](storage.md#signed-urls)).

## A file in the body schema

```ts
import { BodyLimit, Controller, type Input, Post } from 'hinojs'
import { z } from 'zod'

const MiB = 1024 * 1024

const profile = {
  body: z.object({
    name: z.string().min(1),
    avatar: z
      .file()
      .max(2 * MiB, 'At most 2 MB')
      .mime(['image/png', 'image/jpeg']),
    photos: z.array(z.file().max(MiB)).max(5).optional(),
  }),
}

@Controller('profile')
class ProfileController {
  @Post('', profile)
  @BodyLimit(8 * MiB) // the whole form: the avatar, five photos and the fields
  save({ body }: Input<typeof profile>) {
    return { name: body.name, size: body.avatar.size, photos: body.photos?.length ?? 0 }
  }
}
```

`body.avatar` is a [`File`](https://developer.mozilla.org/docs/Web/API/File): `stream()`,
`arrayBuffer()`, `size`, `name`, `type`. The rules are the schema library's own, so any
Standard Schema library with a rule for files works. A file that breaks one is a `400`, with
the field in `errors`:

```json
{
  "status": 400,
  "detail": "Request validation failed",
  "errors": [{ "in": "body", "path": "photos.1", "message": "Too big: expected file to have <=1048576 bytes" }]
}
```

Three things about forms are taken care of:

- **A file input that was left empty** is sent by browsers as a file without a name and
  content. Hino leaves it out, so a required file is reported as missing and an optional one is
  `undefined`.
- **A list with one file** looks like a single file in a form. Where the schema says the field
  is a list, `z.array(z.file())`, the handler gets a list. Hino learns it from the JSON Schema
  that the library makes. With a library that makes none, name the field `photos[]`, which is
  always a list, or accept both.
- **Everything else is text**, so a number is `z.coerce.number()`. One text is not made a
  list: name a group of checkboxes `tags[]`, or accept both with
  `z.array(z.string()).or(z.string())`.

The [OpenAPI document](openapi.md) describes such a body as `multipart/form-data`, with the
size and the types of each file, and the [typed client](client.md#inputs) sends it when an
object has a `File` in it.

## The size of the request

`bodyLimit` is on by default, at 1 MiB, for every `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS` and
`@All` route of a controller, and for every other one with a `body` schema. An upload route almost always needs its own:

```ts
@Controller('documents')
class DocumentController {
  @Post()
  @BodyLimit(20 * 1024 * 1024)
  add() {}
}
```

It counts the whole request, so make it a little larger than the files. The schema can only
look at a file that is in memory already: `z.file().max()` is the rule the client is told
about, and `@BodyLimit()` is what protects the server. See
[Body size](validation.md#body-size) for what it covers.

## Large files

`uploadParts()` gives the parts of a `multipart/form-data` request one after another, as they
arrive. It needs a parser, `@fastify/busboy`, which Hino does not install by itself:

```sh
pnpm add @fastify/busboy
```

```ts
import { createWriteStream } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { BodyLimit, Controller, type Input, Post } from 'hinojs'
import { uploadParts } from 'hinojs/upload'
import type { Context } from 'hono'

const GiB = 1024 ** 3

@Controller('videos')
class VideoController {
  @Post()
  @BodyLimit(2 * GiB + 1024 * 1024) // the files, and a little for the rest of the form
  async add(_input: Input, c: Context) {
    const saved: string[] = []
    for await (const part of uploadParts(c, { maxFileSize: GiB, maxFiles: 2 })) {
      if (part.kind === 'field') continue // part.name, part.value
      const id = randomUUID()
      try {
        await pipeline(part.stream, createWriteStream(`/data/${id}.part`))
        await rename(`/data/${id}.part`, `/data/${id}`)
      } catch (error) {
        await rm(`/data/${id}.part`, { force: true })
        throw error
      }
      saved.push(id)
    }
    return { saved }
  }
}
```

- **No `body` schema on the route.** It would read the form into memory first, and
  `uploadParts()` then says that the body was read.
- **Guards, middleware and [rate limits](rate-limiting.md) run first**, as for any route. A
  request that a guard refuses is answered before its body is read.
- **`part.stream` is a web stream**, a `ReadableStream`. It is read from the connection as fast
  as you read it: a slow disk slows the client down and fills no memory.
- **Read a file inside the loop, with `await`.** The next part is behind it. Leaving the loop, with
  `return`, `break` or an error, closes the request, so write `return await save(part.stream)`
  and not `return save(part.stream)`. A file that you do not read is skipped.
- **To read only the start of a file**, leave a `for await` over its stream with `break`, or call
  `releaseLock()` or `cancel()` on its reader: the rest is skipped. A reader that you keep and do
  not read holds up the parts behind it until the request runs out of time, since it looks the
  same as one that is slow.
- **Fields come in the order of the form.** A field that decides what happens to a file has to
  be in front of it. Check fields with a schema of your own: `Fields.parse({ title })`.

### When it ends early

The client goes away, a file is larger than it may be, the form is cut short: each of them
makes `part.stream` fail, and the loop with it. A file is complete only when its stream has
ended without an error. So write to a name of its own, give the file its real name afterwards,
and delete what is left when it fails, as above. The error is one of Hino's exceptions, so
let it go on: the client gets a `413` or a `400`, if it is still there.

### Limits

| Option | Default | |
|---|---|---|
| `maxFileSize` | none: you have to say it | bytes of one file; `Infinity` leaves it to the body limit |
| `maxFiles` | 10 | files in the form |
| `maxFields` | 100 | fields that are not files |
| `maxFieldSize` | 64 KiB | bytes of one such field, which is held in memory |
| `maxHeaderSize` | 8 KiB | bytes of the headers of one part. What is over is not read, and the request goes on |

The two counts are whole numbers. A limit that is negative or no number is an error, and the
request a `500`: check one that comes from the environment when the app starts.

Passing one of the first four is a `413 Payload Too Large` that says which one and names the
field. What is not `multipart/form-data` is a `415`, and a form that cannot be read is a `400`.

**Always give the route a `@BodyLimit()` too**, a little above the sum of the files. It is the
only limit on what is not a file or a field: text in front of the first part and behind the
last one, and parts that are skipped.

Two things are passed over without an error: the headers of a part after `maxHeaderSize`, which
are cut there, and a part without a valid `Content-Disposition: form-data`, which is skipped. So
check that what you need has come, as the [example](#example) does. A file input that was left
empty is not a part either, though it counts as a file.

### The time an upload may take

Node gives a request 300 seconds to arrive, its body included. After that it closes the
connection, with a `408 Request Timeout` where the client still reads one, and `part.stream`
fails as for a client that went away. That is about 375 MB from a client that sends 10 Mbit/s,
and 1 GiB needs about 29 Mbit/s. A slow disk counts too, since it slows the client down.
For larger files give `listen()` more time:

```ts
import { listen } from 'hinojs/node'

await listen(app, { port: 3000, requestTimeout: 60 * 60 * 1000 }) // an hour: 4.5 GB at 10 Mbit/s
```

It holds for every route of the server. `0` turns it off, and then a client that sends one byte
now and then keeps its connection for as long as it likes, and enough of them use up the
server's connections: do that only behind a proxy with a limit of its own. A server that you make
yourself has the same setting, `server.requestTimeout`. The time that a connection with no
request stays open is another option, [`keepAliveTimeout`](lifecycle.md#serving-on-node). Proxies and load balancers in front
have their own times and body sizes, such as nginx's `client_max_body_size`.

### In the OpenAPI document

The route has no `body` schema, so say what it takes with `@ApiBody()`. It describes, and
checks nothing:

```ts
import { ApiBody } from 'hinojs/openapi'

@Controller('videos')
class VideoController {
  @Post()
  @ApiBody({ schema: z.object({ title: z.string(), video: z.file().mime('video/mp4') }) })
  add() {}
}
```

## What the client says is a claim

The name of a file and its content type are text that the client wrote. Anyone can send
`me.png`, `image/png` and a page of HTML.

**Never make a path from the client's name.** It can be `../../etc/passwd`, `CON`, a name that
exists already, or 4,000 characters long. Make a name of your own, such as `randomUUID()`, and
keep the client's in the database, to show it. `file.name` of a `File` is whatever was sent.
`part.filename` of `uploadParts()` has lost what is in front of the last `/` or `\`, which makes
it nicer to show and no safer as a path: it can still be `..`, have a NUL in it, or be
`C:evil.txt`, which Windows reads as a file on another drive.

**Look at the first bytes** to know what a file is. `z.file().mime()` compares the client's
claim: it is for a good error message, not for safety.

```ts
function typeOf(head: Uint8Array): string | undefined {
  const text = Buffer.from(head).toString('latin1')
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (text.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (text.startsWith('%PDF-')) return 'application/pdf'
  return undefined
}

const type = typeOf(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
if (type !== 'image/png') throw new BadRequestException('The picture is not a PNG image')
```

Check a streamed file when it has been written, before it gets its real name: a chunk of a
stream can be a single byte. The first bytes say what a file starts as, and a file can be two
things at once. For pictures, making a new picture from the upload removes what else was in
it. Take only the types you need; leave out SVG and HTML, which can run scripts.

## Sending files back

A file that a user sent is dangerous when a browser opens it as a page of your site: its
scripts then run with your user's session.

```ts
// Characters that turn the direction of a text: with them "exe" can be shown as if it were not the end.
const shown = (name: string) => name.replace(/[\p{Cs}\u202A-\u202E\u2066-\u2069]/gu, '_')

@Controller('files')
class FileController {
  readonly #files = inject(FileStore)

  @Get(':id')
  download({ params }: Input, c: Context) {
    const file = this.#files.find(params.id!)
    return c.body(file.stream(), 200, {
      'content-type': file.type, // what you found, not what the client said
      'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(shown(file.name))}`,
    })
  }
}
```

- **`Content-Disposition: attachment`** makes the browser save the file and not open it.
  Encode the name: it is the client's text in a header.
- **`X-Content-Type-Options: nosniff`** stops the browser from finding another type in the
  content.
- **Another origin** for what has to be shown in the page, such as `files.example-cdn.com` with no
  cookies of yours: then a script in a file has nothing to steal. A subdomain of your site is
  weaker, since it can set cookies for the whole site.
- **Do not write uploads into a folder that a web server serves**, and check on each download
  that this caller may have this file: an id that is hard to guess is not a permission.

## Example

The [uploads example](../examples/uploads/app.ts) takes a picture through the schema and a video as a
stream, keeps what the content says it is, and sends both back as downloads.

All the examples are described in [Examples](examples.md).
