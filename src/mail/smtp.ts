import { createTransport, type Transporter } from 'nodemailer'
import { onePerInvocation } from '../background.js'
import { MailError, type MailTransport } from './index.js'

// Codes of Node and OpenSSL that say what went wrong and name nothing: only these are passed on.
const REASONS = new Set(
  (
    'ECONNREFUSED ECONNRESET ETIMEDOUT EHOSTUNREACH ENETUNREACH EPIPE ENOTFOUND EAI_AGAIN ' +
    'DEPTH_ZERO_SELF_SIGNED_CERT SELF_SIGNED_CERT_IN_CHAIN UNABLE_TO_VERIFY_LEAF_SIGNATURE ' +
    'UNABLE_TO_GET_ISSUER_CERT UNABLE_TO_GET_ISSUER_CERT_LOCALLY CERT_HAS_EXPIRED CERT_NOT_YET_VALID ' +
    'ERR_TLS_CERT_ALTNAME_INVALID ERR_SSL_WRONG_VERSION_NUMBER ' +
    'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION'
  ).split(' '),
)

export interface SmtpOptions {
  /**
   * `smtps://user:password@host` for TLS from the start (port 465), `smtp://user:password@host`
   * for STARTTLS (port 587), which the server then has to offer. Encode `@`, `:` and `%` in the
   * user and the password, as `encodeURIComponent()` does.
   */
  url: string
  /**
   * Also send when an `smtp:` server offers no TLS, as Mailpit on your machine does not. Refused
   * together with a password.
   */
  plaintext?: boolean
}

/** What nodemailer says about a failure. */
interface Failed {
  code?: unknown
  originalCode?: unknown
  command?: string
  recipient?: string
  responseCode?: number
  rejectedErrors?: Failed[]
}

function read(url: string) {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // Node's own error repeats the URL, with its password.
    throw new Error('hino: smtp(): the url is not a URL.')
  }
  const { protocol, hostname, port, username, password, pathname, search, hash } = parsed
  if ((protocol !== 'smtp:' && protocol !== 'smtps:') || !hostname) {
    throw new Error('hino: smtp(): the url has to be smtp://host or smtps://host.')
  }
  if (pathname.replace('/', '') || search || hash) {
    throw new Error('hino: smtp(): the url takes no path and no query.')
  }
  const secure = protocol === 'smtps:'
  let auth: { user: string; pass: string } | undefined
  try {
    if (username || password)
      auth = { user: decodeURIComponent(username), pass: decodeURIComponent(password) }
  } catch {
    throw new Error(
      'hino: smtp(): the user or the password has a "%" that is not encoded. Write it as "%25".',
    )
  }
  return {
    host: hostname.replace(/^\[|\]$/g, ''),
    port: port ? Number(port) : secure ? 465 : 587,
    secure,
    auth,
  }
}

/** Sends mails to an SMTP server with nodemailer, over connections that are kept open. */
export function smtp({ url, plaintext = false }: SmtpOptions): MailTransport {
  const server = read(url)
  if (plaintext && server.auth) {
    throw new Error('hino: smtp(): a password is not sent without TLS. Remove plaintext, or the password.')
  }
  // Made with the first mail: a server that is down does not stop the boot. It keeps connections.
  const open = (): Transporter =>
    createTransport({
      ...server,
      pool: true,
      maxConnections: 5,
      // The queue tries again. nodemailer's own requeue could send a mail twice.
      maxRequeues: 0,
      requireTLS: !server.secure && !plaintext,
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      // Also the wait for the answer after DATA, while the server scans the mail. A send given up
      // then is sent again although the server has it, so: the 10 minutes of RFC 5321.
      socketTimeout: 600_000,
      dnsTimeout: 10_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    })

  let transporter = onePerInvocation(open)
  return {
    async send({ messageId, from, to, replyTo, envelope, subject, text, html, attachments }) {
      try {
        const info = await transporter.get().sendMail({
          messageId,
          from: { name: from.name ?? '', address: from.address },
          to: to.map(({ name, address }) => ({ name: name ?? '', address })),
          replyTo: replyTo && { name: replyTo.name ?? '', address: replyTo.address },
          envelope: envelope && { from: from.address, to: envelope },
          subject,
          text,
          html,
          attachments: attachments?.map(({ filename, contentType, content }) => ({
            filename,
            contentType,
            // nodemailer shows a `message/rfc822` in the mail itself.
            contentDisposition: 'attachment' as const,
            content: typeof content === 'string' ? content : Buffer.from(content),
          })),
        })
        const { rejected = [], rejectedErrors = [] } = info as {
          rejected?: string[]
          rejectedErrors?: Failed[]
        }
        return {
          rejected: rejected.map((address) => ({
            address,
            responseCode: rejectedErrors.find((one) => one.recipient === address)?.responseCode,
          })),
        }
      } catch (error) {
        const { code, originalCode, responseCode, command, rejectedErrors } = error as Failed
        const status = typeof responseCode === 'number' ? responseCode : undefined
        const kind = typeof code === 'string' ? code : 'UNKNOWN'
        const reason = [originalCode, code].find((one) => typeof one === 'string' && REASONS.has(one))
        // Only a refusal of the message, or of every recipient, is final: a wrong password, a
        // sender that is not allowed yet or an outage may be put right before the last try.
        const final =
          kind === 'EMESSAGE'
            ? (status ?? 0) >= 500
            : kind === 'EENVELOPE' &&
              command === 'RCPT TO' &&
              // An empty list says nothing of any recipient, and `every()` would be true of it.
              (rejectedErrors?.length ? rejectedErrors.map((one) => one.responseCode) : [status]).every(
                (one) => (one ?? 0) >= 500,
              )
        throw new MailError(kind, status, final, reason as string | undefined)
      }
    },
    close() {
      transporter.made()?.close()
      transporter = onePerInvocation(open)
    },
  }
}
