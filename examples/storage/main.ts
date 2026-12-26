import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from 'hinojs'
import { listen } from 'hinojs/node'
import { s3Storage } from 'hinojs/storage/s3'
import { options } from './app.js'

const { S3_URL, S3_REGION = 'us-east-1', S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env
// With S3_URL, the URL of a bucket, the files are there. Without it, in a folder of this machine.
const s3 = S3_URL
  ? s3Storage({
      url: S3_URL,
      region: S3_REGION,
      accessKeyId: S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: S3_SECRET_ACCESS_KEY ?? '',
    })
  : undefined

const app = await createApp(options(process.env.FILES ?? join(tmpdir(), 'hino-storage'), s3))

await listen(app, { port: Number(process.env.PORT ?? 3000) })
