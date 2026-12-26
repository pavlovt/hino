import {
  type ArgumentMetadata,
  type ArgumentsHost,
  BadRequestException,
  Catch,
  type ExceptionFilter,
  HttpException,
} from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import {
  CHALLENGE,
  INVALID,
  type Issue,
  MALFORMED,
  noRoute,
  PROBLEM_TYPE,
  type Problem,
  problem,
  Refused,
  SIGN_IN,
  tooLarge,
} from '../../shared/errors.js'
import { BODY_LIMIT } from '../../shared/limits.js'

/** What the validation pipe throws. */
export class InvalidException extends BadRequestException {
  part: Issue['in'] = 'body'

  constructor(readonly errors: Array<Omit<Issue, 'in'>>) {
    super(INVALID)
  }
}

/** The factory of the exception does not learn which part of the request it was, but the pipe does. */
export async function inPart<T>(work: Promise<T>, { type }: ArgumentMetadata): Promise<T> {
  try {
    return await work
  } catch (error) {
    if (error instanceof InvalidException)
      error.part = type === 'param' ? 'params' : (type as 'body' | 'query')
    throw error
  }
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(error: unknown, host: ArgumentsHost) {
    const { httpAdapter } = this.adapterHost
    const http = host.switchToHttp()
    const request = http.getRequest()
    const document = describe(error, () =>
      noRoute(httpAdapter.getRequestMethod(request), httpAdapter.getRequestUrl(request).split('?')[0]),
    )
    const response = http.getResponse()
    httpAdapter.setHeader(response, 'Content-Type', PROBLEM_TYPE)
    if (document.status === 401) httpAdapter.setHeader(response, 'WWW-Authenticate', CHALLENGE)
    httpAdapter.reply(response, document, document.status)
  }
}

function describe(error: unknown, unknownRoute: () => string): Problem {
  if (error instanceof Refused) return problem(error.status, error.message)
  if (error instanceof InvalidException) {
    const { part, errors } = error
    return problem(
      400,
      INVALID,
      errors.map(({ path, message }) => ({ in: part, path, message })),
    )
  }
  // The parsers of both adapters throw errors of their own, with a status.
  const status =
    error instanceof HttpException ? error.getStatus() : (error as { statusCode?: number })?.statusCode
  if (status === 400) return problem(400, MALFORMED)
  if (status === 401) return problem(401, SIGN_IN)
  if (status === 404) return problem(404, unknownRoute())
  if (status === 413) return problem(413, tooLarge(BODY_LIMIT))
  return problem(500)
}
