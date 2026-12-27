/**
 * The request with another body or other headers. Some frameworks hand over an object that only behaves
 * like a `Request`, as Nuxt does with a `Proxy`. The platform refuses to copy one, so it is made again
 * from its parts.
 */
export function copyRequest(raw: Request, init: RequestInit): Request {
  try {
    return new Request(raw, init)
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    const { method, headers, signal } = raw
    return new Request(raw.url, { method, headers, signal, ...init })
  }
}
