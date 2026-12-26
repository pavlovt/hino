// Plain `node:http`, so that the bytes are compared and nothing is made nicer on the way.
import { Agent, type IncomingHttpHeaders, request } from 'node:http'
import type { LoadVariant } from '../../load/generator.js'

export interface Received {
  status: number
  headers: IncomingHttpHeaders
  body: Buffer
}

export const agent = new Agent({ keepAlive: true, maxSockets: 32 })

/**
 * Windows lets a new connection to this machine time out now and then, when thousands were made before it.
 * No request was sent on it, so trying again hides nothing about the server.
 */
export async function connected<T>(work: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await work()
    } catch (error) {
      const { syscall, code } = error as NodeJS.ErrnoException
      if (tries === 5 || syscall !== 'connect' || code !== 'ETIMEDOUT') throw error
    }
  }
}

const PATIENCE = 300

export interface SendOptions {
  /**
   * For a body that is too large. A server that judges by `Content-Length` answers at once and may close,
   * and sending meanwhile would be a race. One that counts gets the body after a moment.
   */
  headersFirst?: boolean
}

export const send = (url: string, request: LoadVariant, options?: SendOptions) =>
  connected(() => sendOnce(url, request, options))

function sendOnce(
  url: string,
  { method = 'GET', path, headers = {}, body }: LoadVariant,
  { headersFirst = false }: SendOptions = {},
): Promise<Received> {
  return new Promise((resolve, reject) => {
    const length = body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }
    const sent = request(
      `${url}${path}`,
      { method, headers: { ...headers, ...length }, agent: headersFirst ? false : agent },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('error', reject)
        response.on('end', () => {
          resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) })
          if (headersFirst) sent.destroy()
        })
      },
    )
    sent.on('error', reject) // does nothing after the answer
    sent.setTimeout(30_000, () => sent.destroy(new Error(`No answer to ${method} ${path} in 30 seconds`)))
    if (!headersFirst) {
      sent.end(body)
      return
    }
    sent.flushHeaders()
    const timer = setTimeout(() => sent.end(body), PATIENCE)
    sent.on('response', () => clearTimeout(timer))
  })
}
