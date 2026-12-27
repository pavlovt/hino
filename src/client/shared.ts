// What the client of routes and the one of GraphQL share.

export type FetchLike = (input: string, init: RequestInit) => Response | Promise<Response>

/** A response with a status outside 200 to 299. `problem` is the problem document, when the server sent one. */
export class ClientError extends Error {
  override name = 'ClientError'

  constructor(
    readonly status: number,
    readonly problem:
      | { type?: string; title?: string; status?: number; detail?: string; [key: string]: unknown }
      | undefined,
    readonly response: Response,
  ) {
    super(problem?.detail ?? problem?.title ?? `Request failed with status ${status}`)
  }
}

/** The problem document: an object, and nothing else that JSON can be. */
export const problemOf = (body: unknown): ClientError['problem'] =>
  typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as ClientError['problem'])
    : undefined

/** Not `application/json-seq`. A comma stands between two of the header that were joined. */
export const isJson = (response: Response): boolean =>
  /[/+]json\s*(?:[;,]|$)/i.test(response.headers.get('content-type') ?? '')

/** The problem document of a refusal. The response can still be read after it. */
export async function problemIn(response: Response): Promise<ClientError['problem']> {
  if (!isJson(response)) return undefined
  return problemOf(
    await response
      .clone()
      .json()
      .catch(() => undefined),
  )
}

/**
 * Header names have no case, so a later `authorization` replaces an earlier `Authorization`.
 * Left as they are, both would be sent, joined with a comma.
 */
export function mergeHeaders(
  headers: Record<string, string>,
  sources: Array<Record<string, unknown> | undefined>,
): Record<string, string> {
  for (const source of sources) {
    for (const [name, value] of Object.entries(source ?? {})) {
      if (value !== undefined && value !== null) headers[name.toLowerCase()] = String(value)
    }
  }
  return headers
}

/** One event as it came. An id that has no data behind it is no event, and still the position to resume from. */
export interface StreamMessage {
  event: string
  id: string | undefined
  data: string | undefined
}

/** Reads a `text/event-stream` body: every event that has data or an id. */
export async function* readMessages(response: Response): AsyncGenerator<StreamMessage> {
  if (!response.body) return
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  // The line that has not ended yet, in the pieces it came in: joined once, however many they are.
  let pieces: string[] = []
  // A line ends with a carriage return at once. A line feed right behind it belongs to it.
  let returned = false
  let event = ''
  let id: string | undefined
  let data: string[] = []
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === '') continue
      const text = returned && value.startsWith('\n') ? value.slice(1) : value
      returned = value.endsWith('\r')
      const [head, ...rest] = text.split(/\r\n?|\n/)
      pieces.push(head!)
      for (const next of rest) {
        const line = pieces.join('')
        pieces = [next]
        if (line.startsWith('data:')) data.push(line.slice(line.charAt(5) === ' ' ? 6 : 5))
        else if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('id:')) id = line.slice(line.charAt(3) === ' ' ? 4 : 3)
        if (line !== '') continue
        // An empty line ends the event.
        const ended = { event, id, data: data.length === 0 ? undefined : data.join('\n') }
        event = ''
        id = undefined
        data = []
        if (ended.data !== undefined || ended.id !== undefined) yield ended
      }
    }
  } finally {
    // Leaving the loop early, with `break` or an error, closes the connection.
    await reader.cancel().catch(() => {})
  }
}

/**
 * Reads the stream of an `@Sse()` route: yields the JSON data of each event, and throws a
 * `ClientError` for the `error` event that ends a stream which failed on the server.
 * `onEventId` hears each id: that of an event right before the event is yielded.
 */
export async function* readEvents(
  response: Response,
  onEventId: ((id: string) => void) | undefined,
): AsyncGenerator<unknown> {
  for await (const { event, id, data } of readMessages(response)) {
    let parsed: unknown = data
    try {
      if (data !== undefined) parsed = JSON.parse(data)
    } catch {}
    if (data !== undefined && event === 'error') {
      const problem = problemOf(parsed)
      throw new ClientError(problem?.status ?? 500, problem, response)
    }
    if (id !== undefined) onEventId?.(id)
    if (data !== undefined) yield parsed
  }
}
