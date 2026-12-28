import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { forLog } from '../error-for-log.js'
import type { Logger } from '../logger.js'
import { isLogged } from './logged.js'
import { suspicious } from './suspicious.js'

/** An RFC 9457 problem document. */
export interface ProblemDetails {
  type: string
  title: string
  status: number
  detail?: string
  [extension: string]: unknown
}

export interface HttpExceptionOptions {
  cause?: unknown
  /** Problem type URI. Defaults to `about:blank`. */
  type?: string
  /** Extra response headers, for example `WWW-Authenticate`. */
  headers?: Record<string, string>
}

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  426: 'Upgrade Required',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
}

/** @internal */
export function titleFor(status: number): string {
  return TITLES[status] ?? (status >= 500 ? 'Server Error' : 'Error')
}

/**
 * An error with an HTTP status. hino renders it as `application/problem+json`.
 * Pass a string for the detail, or an object whose keys become problem extensions.
 */
export class HttpException extends Error {
  readonly status: number
  readonly detail: string | undefined
  readonly type: string
  readonly headers: Record<string, string> | undefined
  readonly extensions: Record<string, unknown>

  constructor(
    response: string | Record<string, unknown>,
    status: number,
    options: HttpExceptionOptions = {},
  ) {
    const title = titleFor(status)
    let detail: string | undefined
    let extensions: Record<string, unknown> = {}
    if (typeof response === 'string') {
      detail = response === title ? undefined : response
    } else {
      const { detail: given, message, ...rest } = response
      extensions = rest
      const text = given ?? message
      detail = typeof text === 'string' ? text : undefined
    }
    super(detail ?? title, { cause: options.cause })
    this.name = new.target.name
    this.status = status
    this.detail = detail
    this.type = options.type ?? 'about:blank'
    this.headers = options.headers
    this.extensions = extensions
  }

  getStatus(): number {
    return this.status
  }

  /** The problem document sent to the client. */
  getResponse(): ProblemDetails {
    // The extensions first: a field named `status`, `type` or `title` among them does not
    // replace what the exception says, and `status` is the status that is sent.
    const problem: ProblemDetails = {
      ...this.extensions,
      type: this.type,
      title: titleFor(this.status),
      status: this.status,
    }
    if (this.detail !== undefined) problem.detail = this.detail
    return problem
  }
}

type Message = string | Record<string, unknown>

function define(status: number) {
  return class extends HttpException {
    constructor(message?: Message, options?: HttpExceptionOptions) {
      super(message ?? titleFor(status), status, options)
    }
  }
}

export class BadRequestException extends define(400) {}
export class UnauthorizedException extends define(401) {}
export class ForbiddenException extends define(403) {}
export class NotFoundException extends define(404) {}
export class MethodNotAllowedException extends define(405) {}
export class NotAcceptableException extends define(406) {}
export class RequestTimeoutException extends define(408) {}
export class ConflictException extends define(409) {}
export class GoneException extends define(410) {}
export class PayloadTooLargeException extends define(413) {}
export class UnsupportedMediaTypeException extends define(415) {}
export class UnprocessableEntityException extends define(422) {}
export class TooManyRequestsException extends define(429) {}
export class InternalServerErrorException extends define(500) {}
export class NotImplementedException extends define(501) {}
export class BadGatewayException extends define(502) {}
export class ServiceUnavailableException extends define(503) {}
export class GatewayTimeoutException extends define(504) {}

export interface ValidationIssue {
  /** Which part of the request failed. */
  in: 'params' | 'query' | 'headers' | 'cookies' | 'body'
  /** Dotted path inside that part; empty for the part itself. */
  path: string
  message: string
}

/**
 * Thrown when a request does not match the route's schemas, and by `checkValue()`. Rendered with an `errors`
 * list, as a 400 unless `status` says another.
 */
export class ValidationException extends BadRequestException {
  override readonly status: number

  constructor(
    readonly issues: ValidationIssue[],
    options: { status?: number } = {},
  ) {
    super({ detail: 'Request validation failed', errors: issues })
    this.status = options.status ?? 400
  }
}

export function problemResponse(problem: ProblemDetails, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(problem), {
    status: problem.status,
    // A plain object, which `@hono/node-server` writes as it is; `Headers` it has to read back.
    headers: headers ? withProblemType(headers) : { 'content-type': PROBLEM_TYPE },
  })
}

const PROBLEM_TYPE = 'application/problem+json'

// Headers of the caller's own go through `Headers`: it refuses what is no header, knows that
// `Content-Type` and `content-type` are one, and keeps every `Set-Cookie`, which an object cannot.
function withProblemType(headers: Record<string, string>): Headers {
  const merged = new Headers(headers)
  merged.set('content-type', PROBLEM_TYPE)
  return merged
}

/**
 * Turns an error of your own into an HTTP error. Return an `HttpException`, a `Response`, or
 * nothing to leave the error a 500. It is not called for an `HttpException` or for Hono's
 * `HTTPException`, which already say what to send.
 */
export type ErrorMapper = (error: unknown, c: Context) => HttpException | Response | undefined

/**
 * Gives a problem the application's own shape, for an API whose clients expect another body
 * than `application/problem+json`. It is called for every error Hino answers as a document:
 * a thrown exception, a request that fails its schemas, a guard that refuses, a body over the
 * limit, and a path with no route. `error` is what was thrown (a `ValidationException` has
 * `issues`), and is `undefined` when no route matched. Return a `Response` to send it, with
 * the exception's headers added to it; return nothing for the problem document.
 */
export type ProblemRenderer = (problem: ProblemDetails, c: Context, error: unknown) => Response | undefined

/** The response for a problem: what `renderProblem` gives for it, else the problem document. */
export function sendProblem(
  problem: ProblemDetails,
  headers: Record<string, string> | undefined,
  c: Context,
  logger: Logger,
  renderProblem?: ProblemRenderer,
  error?: unknown,
): Response {
  if (renderProblem) {
    let own: Response | undefined
    try {
      own = renderProblem(problem, c, error)
    } catch (failure) {
      logger.forRequest(c).error('renderProblem failed', { error: forLog(failure) })
    }
    if (own instanceof Response) {
      if (!headers) return own
      // A response's headers may be read-only, so the exception's go onto a copy.
      const merged = new Headers(own.headers)
      for (const [name, value] of Object.entries(headers)) if (!merged.has(name)) merged.set(name, value)
      return new Response(own.body, { status: own.status, statusText: own.statusText, headers: merged })
    }
  }
  return problemResponse(problem, headers)
}

/** Turns any thrown value into a response. Unknown errors become a 500 without details and are logged. */
export function renderError(
  error: unknown,
  c: Context,
  logger: Logger,
  mapError?: ErrorMapper,
  renderProblem?: ProblemRenderer,
): Response {
  const resolved = resolveError(error, c, logger, mapError)
  return resolved instanceof Response
    ? resolved
    : sendProblem(resolved.problem, resolved.headers, c, logger, renderProblem, resolved.error)
}

/**
 * The request's logger, or none where it writes nothing of this level: `log?.error(…)` then does
 * not even make what it would be given, such as the error cleaned for the log.
 */
function writing(logger: Logger, c: Context, level: 'warn' | 'error'): Logger | undefined {
  const own = logger.forRequest(c)
  return own.isLevelEnabled?.(level) === false ? undefined : own
}

/**
 * What a thrown value comes to: a response that is ready, or the problem to send with its
 * headers, and the error it came from. `renderError` sends the problem as a document; a page
 * for it can be made from this.
 */
export function resolveError(
  error: unknown,
  c: Context,
  logger: Logger,
  mapError?: ErrorMapper,
): Response | { problem: ProblemDetails; headers: Record<string, string> | undefined; error: unknown } {
  if (mapError && !(error instanceof HttpException) && !(error instanceof HTTPException)) {
    let mapped: ReturnType<ErrorMapper>
    try {
      mapped = mapError(error, c)
    } catch (failure) {
      logger.forRequest(c).error('mapError failed', { error: forLog(failure) })
    }
    if (mapped instanceof Response) return mapped
    if (mapped instanceof HttpException) {
      // The mapped exception says what to send; the log keeps what was thrown.
      if (mapped.status >= 500 && !isLogged(mapped)) {
        writing(logger, c, 'error')?.error(mapped.message, {
          error: forLog(error),
          method: c.req.method,
          path: c.req.path,
        })
      } else if (suspicious.has(mapped)) {
        writing(logger, c, 'warn')?.warn(mapped.message, {
          error: forLog(error),
          method: c.req.method,
          path: c.req.path,
        })
      }
      return { problem: mapped.getResponse(), headers: mapped.headers, error: mapped }
    }
  }
  if (error instanceof HttpException) {
    const log = error.status >= 500 && !isLogged(error) ? writing(logger, c, 'error') : undefined
    if (log) {
      const cleaned = forLog(error)
      // One that cannot be read is a text here, without a message.
      log.error((cleaned as unknown as Error).message || titleFor(error.status), {
        error: cleaned,
        method: c.req.method,
        path: c.req.path,
      })
    }
    return { problem: error.getResponse(), headers: error.headers, error }
  }
  if (error instanceof HTTPException) {
    const log = error.status >= 500 ? writing(logger, c, 'error') : undefined
    if (log) {
      const cleaned = forLog(error)
      log.error((cleaned as unknown as Error).message || titleFor(error.status), {
        error: cleaned,
        method: c.req.method,
        path: c.req.path,
      })
    }
    if (error.res) return error.getResponse()
    const problem: ProblemDetails = {
      type: 'about:blank',
      title: titleFor(error.status),
      status: error.status,
    }
    if (error.message && error.message !== problem.title) problem.detail = error.message
    return { problem, headers: undefined, error }
  }
  writing(logger, c, 'error')?.error('Unhandled error', {
    error: forLog(error),
    method: c.req.method,
    path: c.req.path,
  })
  return { problem: { type: 'about:blank', title: titleFor(500), status: 500 }, headers: undefined, error }
}
