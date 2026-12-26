// Who answers: the Claude API, or the recorded answers of an earlier run.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Anthropic, { APIConnectionError, APIError } from '@anthropic-ai/sdk'
import type { Message, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages'

/** Its own name, so that a key set for other work is not spent by accident. */
export const KEY_VARIABLE = 'HINO_EVAL_API_KEY'

export type Request = MessageCreateParamsNonStreaming

export class ModelError extends Error {
  constructor(
    /**
     * `free`: the call was not billed. `lost`: it may have been, so its worst case is charged.
     * `fatal`: every other call would fail too, so the run stops.
     */
    readonly kind: 'free' | 'lost' | 'fatal',
    message: string,
  ) {
    super(message)
  }
}

/** Which call this is: recorded answers are found by it. */
export interface CallKey {
  model: string
  task: string
  call: number
}
export interface Model {
  complete(request: Request, key: CallKey): Promise<Message>
}
export const answerFile = (dir: string, { model, task, call }: CallKey) =>
  join(dir, model, task, `${call}.json`)

const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'])
function codeOf(error: unknown): string | undefined {
  for (let at = error as any; at; at = at.cause) if (typeof at.code === 'string') return at.code
  return undefined
}

export class Claude implements Model {
  private client: Anthropic

  constructor(
    private key: string,
    /** For the tests, which answer on the loopback address. */
    private options: { baseURL?: string; retries?: number; backoff?: number } = {},
  ) {
    if (!/^[\x21-\x7e]{8,}$/.test(key)) throw new Error(`${KEY_VARIABLE} does not hold an API key`)
    // The SDK also reads headers, a log level and more from ANTHROPIC_* when it is made, which may be
    // set for other work. Nothing of that is for us, so it does not see them.
    const others = Object.entries(process.env).filter(([name]) => name.startsWith('ANTHROPIC_'))
    for (const [name] of others) delete process.env[name]
    this.client = new Anthropic({
      apiKey: key,
      authToken: null,
      baseURL: options.baseURL ?? 'https://api.anthropic.com',
      // Retried here, where it is known what a lost answer costs.
      maxRetries: 0,
      logLevel: 'off',
      timeout: 600_000,
    })
    Object.assign(process.env, Object.fromEntries(others))
  }

  private error(kind: ModelError['kind'], error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return new ModelError(kind, message.replaceAll(this.key, '[key]'))
  }

  async complete(request: Request): Promise<Message> {
    const { retries = 4, backoff = 2_000 } = this.options
    for (let tries = 0; ; tries++) {
      let failure: unknown
      try {
        const message = await this.client.messages.stream(request).finalMessage()
        // A stream that was cut has no reason to have stopped.
        if (message.stop_reason) return message
        throw new Error('the answer was cut')
      } catch (error) {
        failure = error
      }
      // An error inside a stream that had begun has no status, and neither has a lost connection.
      const status = failure instanceof APIError ? failure.status : undefined
      const unsent = failure instanceof APIConnectionError && NOT_SENT.has(codeOf(failure) ?? '')
      if (status === undefined && !unsent) throw this.error('lost', failure)
      const again = unsent || status === 408 || status === 409 || status === 429 || status! >= 500
      if (!again) throw this.error('fatal', failure)
      if (tries === retries) throw this.error('free', failure)
      const asked = Number((failure as APIError).headers?.get('retry-after')) * 1_000
      await new Promise((resolve) => setTimeout(resolve, Math.min(asked || backoff * 2 ** tries, 120_000)))
    }
  }
}

/** The answers of an earlier run, under its `answers/`. It makes no call. */
export class Replay implements Model {
  constructor(private dir: string) {}

  async complete(_request: Request, key: CallKey): Promise<Message> {
    const file = answerFile(this.dir, key)
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as Message
    } catch (error) {
      throw new ModelError('free', `no recorded answer at ${file}: ${(error as Error).message}`)
    }
  }
}
