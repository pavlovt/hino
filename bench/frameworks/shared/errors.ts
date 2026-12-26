// The error format of the group "equal work": problem documents (RFC 9457), with the list of what is
// wrong with an invalid request.
import { STATUS_CODES } from 'node:http'
import type { ZodError } from 'zod'

export const PROBLEM_TYPE = 'application/problem+json'

export interface Issue {
  in: 'params' | 'query' | 'body'
  /** `lines.0.quantity` */
  path: string
  message: string
}

export interface Problem {
  type: string
  title: string
  status: number
  detail?: string
  errors?: Issue[]
}

/** The fields in the order in which they are sent. */
export const problem = (status: number, detail?: string, errors?: Issue[]): Problem => ({
  type: 'about:blank',
  title: STATUS_CODES[status] ?? 'Error',
  status,
  ...(detail !== undefined && { detail }),
  ...(errors && { errors }),
})

export const INVALID = 'Request validation failed'
export const MALFORMED = 'Request body is not valid JSON'
export const SIGN_IN = 'Sign in first'
/** Sent with a 401 as `WWW-Authenticate`. */
export const CHALLENGE = 'Bearer'
export const noRoute = (method: string, path: string) => `No route for ${method} ${path}`
export const tooLarge = (limit: number) => `The request body may be ${limit} bytes at most`

/** The 400 for what a schema refused. */
export const invalid = (part: Issue['in'], error: Pick<ZodError, 'issues'>): Problem =>
  problem(
    400,
    INVALID,
    error.issues.map(({ path, message }) => ({ in: part, path: path.join('.'), message })),
  )

/** What the shop throws. It knows no framework, so each variant says once how it is answered. */
export class Refused extends Error {
  constructor(
    readonly status: 400 | 404,
    message: string,
  ) {
    super(message)
  }
}
