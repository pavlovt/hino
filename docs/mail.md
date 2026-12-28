# Mail

`hinojs/mail` sends mail through a queue: the request stores a job and answers, and a consumer
talks to the mail server, with retries.

```ts
import { createApp, Injectable, inject } from 'hinojs'
import { Mailer, mail } from 'hinojs/mail'
import { smtp } from 'hinojs/mail/smtp'
import { queues } from 'hinojs/queue'

@Injectable()
class Welcome {
  private mailer = inject(Mailer)

  send(email: string) {
    return this.mailer.send({ to: email, subject: 'Welcome', text: 'Your account is ready.' })
  }
}

const app = await createApp({
  controllers,
  plugins: [
    queues({ adapter }), // the mail plugin needs it
    mail({ transport: smtp({ url: config.SMTP_URL }), from: { name: 'Shop', address: 'no-reply@shop.example' } }),
  ],
})
```

`smtp()` needs nodemailer: `pnpm add nodemailer`.

## A message

| Field | |
|---|---|
| `to` | An address, or a list of them. |
| `subject` | Up to 998 characters. |
| `text`, `html` | One of them at least. |
| `from` | Default: the `from` of `mail()`. |
| `replyTo` | One address for answers, when that is not the sender. |
| `attachments` | `{ filename, content, contentType? }` or `{ filename, key, contentType? }`. |

An address is `'ann@example.com'`, or `{ name: 'Ann', address: 'ann@example.com' }`. A name and
an address in one string are refused, so a name that a user chose cannot add a recipient. Line
breaks and control characters are refused in addresses, names, subjects and filenames. In a
filename, the characters that turn the direction of a text, which can make `.exe` look like
`.pdf`, become `_`, and so do `/` and `\`. A file without a name is called `attachment`. Only
these fields are taken: `headers`, `raw` or `path` in an object you spread into a message go
nowhere. There is no `cc` or `bcc`.

`html` is a string. Hino does not escape what you put into it: escape what users wrote, or make
the HTML with a template library that does.

## send and sendNow

`send()` checks the message, stores a job and returns `{ messageId }`. `sendNow()` sends at once
and waits for the server: for a script, or when the caller has to know. Nothing tries it again. It
returns `{ messageId, rejected }`, the addresses that were refused while others were taken, and
throws when none was taken.

A queued mail is tried 8 times over about an hour. A refusal of the message, or of every
recipient, with an SMTP 5xx is final at once; a refused sender or a wrong password is tried
again. A recipient refused for now (4xx, such as greylisting) while others were taken gets a job
of its own with the tries that are left: the same `Message-ID` and headers, delivered to that
address alone, so the others get nothing twice. One refused for good is logged by number. When the
queue does not take that job, after four attempts in about 5 seconds, the mail fails for good with
the code `EQUEUE`: those refused for now do not get it. The log has the `messageId` and how many
they are. Do not start such a job again as it is: it is the whole mail, and the others have it.

Every try has the same `Message-ID`, fixed when the mail is made, so a server that compares
them can drop a second copy. A second copy does happen when the server took the mail and the
answer after `DATA` was lost: the connection broke, the server took more than 10 minutes, or
the process died before the job was marked done. It happens too when Redis refuses writes for
longer than those 5 seconds, right after a server took only some of the recipients: then the
failure cannot be recorded either, and the queue runs the whole job again.

With the queue in memory, mails that wait are lost on a restart, and a task or script that does
not serve sends none of them: use `bullmq()`, or `sendNow()`.

While instances of two versions run side by side, a job with a field that the older one does not
know fails there and is tried again, so that no mail goes out without a part of it.

## What is stored

A job holds the addresses, the subject and the text: personal data, in Redis or in the outbox
table. With BullMQ a finished job is removed and the last 1000 failed ones are kept. A
`JobFailed` listener gets the whole job. Attachments are not put into a job: give the key the
file has in [Storage](storage.md), with the `storage()` plugin, and keep the file until the mail
has gone. `sendNow()` takes content too.

Attachments are read into memory to be sent. Those from storage may be 25 MB together, by their
stored size and by what is read; more fails the job for good.

An attachment from storage has the type it was stored with, without its parameters except the
`charset`. A stored `multipart/*` or `message/*` is sent as `application/octet-stream`: a mail
program would take it apart and show what is in it.

Neither errors nor logs name an address or repeat what the mail server answered. A `MailError`
has a `code`, such as `EAUTH`, the `responseCode`, and for a failed connection a `reason`, such
as `ECONNREFUSED` or `DEPTH_ZERO_SELF_SIGNED_CERT`. For a bug in a transport of your own, `code`
is the error's class and the stack is its own, without its message.

## In a transaction

`send()` stores the job at once, also when the transaction it is called in is rolled back later.
Give it the [outbox](outbox.md), and the job is written with the rest:

```ts
@Injectable()
class Checkout {
  private orders = inject(OrderRepository)
  private mailer = inject(Mailer)
  private outbox = inject(Outbox)

  place(email: string) {
    return this.orders.transaction(async () => {
      await this.orders.create({ email })
      await this.mailer.send({ to: email, subject: 'Your order', text: 'Thank you.' }, { outbox: this.outbox })
    })
  }
}
```

## SMTP

- `smtps://user:password@host` is TLS from the start, port 465.
- `smtp://user:password@host` is STARTTLS, port 587. A server that does not offer it gets no mail.
- Encode the user and the password, as `encodeURIComponent()` does: `%` is `%25`, `@` is `%40`.
- `plaintext: true` also sends without TLS, for Mailpit on your machine. It is refused together
  with a password.

Certificates are always checked. For a private authority set `NODE_EXTRA_CA_CERTS`. Connections
are kept open (5 at most), opened by the first mail, so a mail server that is down does not stop
the boot, and closed when the app closes. Connecting and the greeting have 10 seconds. After
that a server may be silent for 10 minutes, as RFC 5321 allows it after `DATA`. `close()` waits
for a mail that is being sent; `listen()` ends the process when a shutdown takes longer than its
time limits, and BullMQ then runs the job again.

## Testing

`memoryMail()` keeps the mails in `sent`. A queued mail is sent after the response, so wait for
it, with `vi.waitFor` or the `idle()` of the memory queue:

```ts
const transport = memoryMail()
const app = await createTestApp({ plugins: [queues(), mail({ transport, from: 'a@shop.example' })] })
```

See [examples/mail](../examples/mail/app.ts).
