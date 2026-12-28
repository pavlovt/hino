import { randomUUID } from 'node:crypto'
import { checkKey, DIRECTION } from '../storage/storage.js'

/** An address, or an address with the name to show: never `"Name <a@b>"` in one string. */
export type MailAddress = string | { name?: string; address: string }

/**
 * A file of a mail: its content, or the key it has in `hinojs/storage`. A queued mail takes
 * only a key, so that the job stays small.
 */
export type MailAttachment = { filename: string; contentType?: string } & (
  | { content: string | Uint8Array; key?: never }
  | { key: string; content?: never }
)

export interface MailMessage {
  to: MailAddress | MailAddress[]
  subject: string
  text?: string
  html?: string
  /** Default: the `from` of `mail()`. */
  from?: MailAddress
  /** Where an answer goes, when that is not the sender. */
  replyTo?: MailAddress
  attachments?: MailAttachment[]
}

export interface Mailbox {
  name?: string
  address: string
}

/** A message that has been checked: what a transport gets, and what a job holds. */
export interface OutgoingMail {
  /** Set once, when the mail is made: every try of one job sends the same. */
  messageId: string
  from: Mailbox
  to: Mailbox[]
  subject: string
  text?: string
  html?: string
  replyTo?: Mailbox
  attachments?: MailAttachment[]
  /**
   * The addresses this copy is delivered to, when that is not all of `to`: the ones a server
   * refused for now and that are tried again. The headers stay those of the whole mail.
   */
  envelope?: string[]
}

// Control characters, with the line breaks that would start another header, and the Unicode ones.
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what this refuses
const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/
const LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/
const LABEL = /^[\p{L}\p{M}\p{N}]([\p{L}\p{M}\p{N}-]{0,61}[\p{L}\p{M}\p{N}])?$/u
// A `multipart` is no file: a mail program takes it apart.
const CONTENT_TYPE = /^(?!multipart\/)[\w.+-]+\/[\w.+-]+$/i
const MESSAGE_ID = /^<[0-9a-f-]{36}@[A-Za-z0-9.-]+>$/

// What is wrong is said without the value: errors end up in logs.
const invalid = (field: string, what: string) => new TypeError(`hino: mail: ${field} ${what}.`)

function text(value: unknown, field: string): string {
  if (typeof value !== 'string') throw invalid(field, 'is not a string')
  return value
}

/** A string that goes into a header. */
function line(value: unknown, field: string, max: number): string {
  const checked = text(value, field)
  if (checked.length > max) throw invalid(field, `is longer than ${max} characters`)
  if (CONTROL.test(checked)) throw invalid(field, 'has a line break or a control character')
  return checked
}

function mailbox(value: unknown, field: string): Mailbox {
  const named = typeof value === 'object' && value !== null
  const address = named ? (value as Mailbox).address : value
  const at = typeof address === 'string' ? address.lastIndexOf('@') : -1
  if (
    typeof address !== 'string' ||
    address.length > 254 ||
    at < 1 ||
    at > 64 ||
    !LOCAL.test(address.slice(0, at)) ||
    !address
      .slice(at + 1)
      .split('.')
      .every((label) => LABEL.test(label))
  ) {
    throw invalid(field, 'is not an email address')
  }
  const name = named ? (value as Mailbox).name : undefined
  return name === undefined ? { address } : { name: line(name, `the name in ${field}`, 200), address }
}

/** Throws for a key that no storage takes, which would fail each time that the mail is tried. */
function storageKey(value: unknown): string {
  const key = text(value, 'key')
  try {
    checkKey(key)
  } catch {
    // Its own error repeats the key.
    throw invalid('the key of an attachment', 'is not a storage key')
  }
  return key
}

/** A name without folders, as a signed download has it: some mail programs would follow them. */
function fileName(value: string): string {
  const name = value.replace(/[\\/]/g, '_').replace(DIRECTION, '_')
  // Nothing, spaces, and the names of a folder and the one above it.
  return /^\s*\.{0,2}\s*$/.test(name) ? 'attachment' : name
}

function attachment(value: MailAttachment): MailAttachment {
  if (typeof value !== 'object' || value === null) throw invalid('an attachment', 'is not an object')
  const { filename, contentType, content, key } = value
  const file: { filename: string; contentType?: string } = {
    // Often the name of an upload, so it is changed and not refused: the mail is still sent.
    filename: fileName(line(filename, 'the filename of an attachment', 255)),
  }
  if (contentType !== undefined) {
    if (!CONTENT_TYPE.test(text(contentType, 'contentType'))) throw invalid('contentType', 'is not a type')
    file.contentType = contentType
  }
  if (key !== undefined && content === undefined) return { ...file, key: storageKey(key) }
  // Nothing else is taken: a mail library would read a path or fetch a URL that it is given.
  if (key === undefined && (typeof content === 'string' || content instanceof Uint8Array)) {
    return { ...file, content }
  }
  throw invalid('an attachment', 'needs content (a string or bytes) or key, and not both')
}

/**
 * Checks a message and copies what a mail is made of, and nothing else: what a caller spread
 * into it, such as `headers`, `raw` or `path`, is not taken along.
 */
export function prepare(message: MailMessage, from: MailAddress, messageId?: string): OutgoingMail {
  const sender = mailbox(message.from ?? from, 'from')
  const recipients = Array.isArray(message.to) ? message.to : [message.to]
  if (recipients.length === 0) throw invalid('to', 'is empty')
  if (messageId !== undefined && !MESSAGE_ID.test(messageId)) throw invalid('messageId', 'is not one of ours')
  const domain = sender.address.slice(sender.address.lastIndexOf('@') + 1)
  const mail: OutgoingMail = {
    messageId: messageId ?? `<${randomUUID()}@${/^[A-Za-z0-9.-]+$/.test(domain) ? domain : 'localhost'}>`,
    from: sender,
    to: recipients.map((to) => mailbox(to, 'to')),
    subject: line(message.subject, 'subject', 998),
  }
  if (message.text !== undefined) mail.text = text(message.text, 'text')
  if (message.html !== undefined) mail.html = text(message.html, 'html')
  if (message.replyTo !== undefined) mail.replyTo = mailbox(message.replyTo, 'replyTo')
  if (mail.text === undefined && mail.html === undefined) throw invalid('text or html', 'is needed')
  if (message.attachments !== undefined) {
    if (!Array.isArray(message.attachments)) throw invalid('attachments', 'is not an array')
    mail.attachments = message.attachments.map(attachment)
  }
  return mail
}
