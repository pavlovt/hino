// Hono as in ../hono-length, and Zod runs synchronously: `zValidator()` calls `safeParseAsync()` by default, for
// which Zod 4 does not use the code that it compiles for an object. The others all call `safeParse()`, and so
// this is the Hono to compare Hino with.
import type { Services } from '../../shared/run.js'
import { type Parse, startWith } from '../hono/equal.js'
import { lengthLimit } from '../hono-length/equal.js'

const parse: Parse = { validationFunction: (schema, value) => schema.safeParse(value) }

export const start = (services: Services) => startWith(services, lengthLimit, parse)
