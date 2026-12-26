// Hono as in ../hono, with one thing changed: the size of a body is read from `Content-Length`, as the other
// frameworks do it. The difference between the two is what `bodyLimit()` costs on Node.

import { problem, tooLarge } from '../../shared/errors.js'
import type { Services } from '../../shared/run.js'
import { documentedLimit, type Limit, refuse, startWith } from '../hono/equal.js'

export const lengthLimit: Limit = (maxSize) => {
  const counted = documentedLimit(maxSize)
  return async (c, next) => {
    const length = c.req.header('content-length')
    if (length === undefined) return counted(c, next) // chunked: only counting tells
    if (Number(length) > maxSize) return refuse(c, problem(413, tooLarge(maxSize)))
    await next()
  }
}

export const start = (services: Services) => startWith(services, lengthLimit)
