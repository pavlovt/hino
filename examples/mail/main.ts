import { smtp } from 'hinojs/mail/smtp'
import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// Without TLS only for Mailpit on this machine. A real server: smtps://user:password@host
const app = await buildApp(
  smtp({ url: process.env.SMTP_URL ?? 'smtp://localhost:1025', plaintext: !process.env.SMTP_URL }),
)
await listen(app, { port: Number(process.env.PORT ?? 3000) })
