// Against a real SMTP server, only when asked for:
//   docker run -p 1025:1025 -p 8025:8025 axllent/mailpit
//   MAILPIT_SMTP_URL=smtp://localhost:1025 MAILPIT_API_URL=http://localhost:8025 pnpm test mailpit
import { expect, it } from 'vitest'
import { prepare } from '../../src/mail/message.js'
import { smtp } from '../../src/mail/smtp.js'

const { MAILPIT_SMTP_URL: url, MAILPIT_API_URL: api } = process.env

it.skipIf(!url || !api)('Mailpit receives the mail with its Message-ID', async () => {
  const transport = smtp({ url: url!, plaintext: true })
  const mail = prepare(
    {
      to: 'ann@example.com',
      replyTo: 'help@shop.example',
      subject: 'Grüße',
      html: '<p>Hi</p>',
      attachments: [{ filename: 'a.txt', content: 'x' }],
    },
    { name: 'Shop', address: 'shop@shop.example' },
  )
  await transport.send(mail as never)
  await transport.close?.()
  const found = (await (
    await fetch(
      `${api}/api/v1/search?query=${encodeURIComponent(`message-id:${mail.messageId.slice(1, -1)}`)}`,
    )
  ).json()) as { messages: Array<{ Subject: string; Attachments: number }> }
  expect(found.messages).toEqual([
    expect.objectContaining({
      Subject: 'Grüße',
      Attachments: 1,
      ReplyTo: [expect.objectContaining({ Address: 'help@shop.example' })],
    }),
  ])
})
