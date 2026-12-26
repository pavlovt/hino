/** Hino on Azure Functions (Node model v4), as docs/runtimes.md shows it. */
import { type Cookie, app as functions, type HttpRequest, type HttpResponseInit } from '@azure/functions'
import { type App, createApp } from 'hinojs'
import { options } from './app.js'

let booting: Promise<App> | undefined

/** One app for each instance, made by its first request. A boot that failed is tried again. */
function boot(): Promise<App> {
  booting ??= createApp({ ...options(), serve: false, trustProxy: 1 }).catch((error: unknown) => {
    booting = undefined
    throw error
  })
  return booting
}

/** The value as it was: Hono has encoded it, and the host encodes it once more. */
function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** `Set-Cookie` lines as Azure's cookies: in `headers` it keeps only one of them. */
function cookiesOf(headers: Headers): Cookie[] {
  return headers.getSetCookie().map((line) => {
    const [pair = '', ...attributes] = line.split(';')
    const cookie: Cookie = {
      name: pair.slice(0, pair.indexOf('=')),
      value: decoded(pair.slice(pair.indexOf('=') + 1)),
    }
    for (const attribute of attributes) {
      const [key = '', value = ''] = attribute.trim().split('=')
      const name = key.toLowerCase()
      if (name === 'path') cookie.path = value
      else if (name === 'domain') cookie.domain = value
      else if (name === 'max-age') cookie.maxAge = Number(value)
      else if (name === 'expires') cookie.expires = new Date(value)
      else if (name === 'samesite') cookie.sameSite = value as Cookie['sameSite']
      else if (name === 'secure') cookie.secure = true
      else if (name === 'httponly') cookie.httpOnly = true
    }
    return cookie
  })
}

export async function hino(request: HttpRequest): Promise<HttpResponseInit> {
  const { method, url } = request
  const body = method === 'GET' || method === 'HEAD' ? null : request.body
  const init = { method, headers: [...request.headers], body, duplex: 'half' }
  const response = await (await boot()).fetch(new Request(url, init as RequestInit))
  const headers = new Headers(response.headers)
  headers.delete('set-cookie')
  return {
    status: response.status,
    headers: [...headers],
    cookies: cookiesOf(response.headers),
    body: response.body as HttpResponseInit['body'],
  }
}

functions.http('hino', {
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  authLevel: 'anonymous', // the app's guards decide
  route: '{*path}',
  handler: hino,
})

functions.hook.appTerminate(async () => {
  await (await booting)?.close()
})
