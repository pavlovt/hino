// Sends operations to the endpoint as a browser would, and keeps the cookies.
import { readFileSync } from 'node:fs'
import type { App } from 'hinojs'

export interface Answer {
  status: number
  // biome-ignore lint/suspicious/noExplicitAny: the tests read into it, and step 4 of M49 gives the types.
  data: any
  errors?: { message: string; path?: (string | number)[]; extensions: Record<string, unknown> }[]
}

export const operation = (name: string) =>
  readFileSync(new URL(`../operations/${name}.graphql`, import.meta.url), 'utf8')

export class Client {
  readonly cookies = new Map<string, string>()
  /** The `Set-Cookie` of the last answer. */
  sent: string[] = []

  constructor(private app: App) {}

  /** An operation of `operations/`. */
  run(name: string, variables: object = {}) {
    return this.ask(operation(name), variables)
  }

  async ask(query: string, variables: object = {}): Promise<Answer> {
    const response = await this.post(query, variables)
    return { status: response.status, ...((await response.json()) as Omit<Answer, 'status'>) }
  }

  post(query: string, variables: object = {}, init: RequestInit = {}) {
    return this.request('/api/graphql', {
      ...init,
      method: 'POST',
      headers: { 'content-type': 'application/json', ...init.headers },
      body: JSON.stringify({ query, variables }),
    })
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    if (this.cookies.size > 0) {
      headers.set('cookie', [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '))
    }
    const response = await this.app.request(path, { ...init, headers })
    this.sent = response.headers.getSetCookie()
    for (const each of this.sent) {
      const [pair = '', ...attributes] = each.split(';')
      const at = pair.indexOf('=')
      if (attributes.some((one) => one.trim().toLowerCase() === 'max-age=0')) {
        this.cookies.delete(pair.slice(0, at))
      } else this.cookies.set(pair.slice(0, at), pair.slice(at + 1))
    }
    return response
  }
}

export const signedIn = async (app: App, { email, password }: { email: string; password: string }) => {
  const client = new Client(app)
  const { errors } = await client.run('SignIn', { email, password })
  if (errors) throw new Error(JSON.stringify(errors))
  return client
}
