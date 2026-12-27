// What the services throw: Hino's exceptions, with `reason` and `issues` as SCHEMA.md lists them.
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from 'hinojs'
import { databaseErrors } from 'hinojs/drizzle'
import { z } from 'zod'

export interface Issue {
  /** From the argument on: `input.address.postcode`. */
  path: string
  message: string
}

export const invalid = (...issues: Issue[]) =>
  new UnprocessableEntityException({ detail: 'Some of the values are not right', issues })

/** Reads `value` with `schema`, or throws every issue. `name` is the name of the argument it came in. */
export function check<S extends z.ZodType>(schema: S, value: unknown, name: string): z.output<S> {
  const { success, data, error } = schema.safeParse(value)
  if (success) return data
  throw invalid(...error.issues.map(({ path, message }) => ({ path: [name, ...path].join('.'), message })))
}

export const conflict = (reason: string, detail: string) => new ConflictException({ reason, detail })
export const forbidden = (reason: string, detail: string) => new ForbiddenException({ reason, detail })
export const missing = (reason: string, detail: string) => new NotFoundException({ reason, detail })
export const unauthenticated = (reason: string, detail: string) =>
  new UnauthorizedException({ reason, detail })

/** PostgreSQL would refuse a text that is no UUID with an error. For the store it is an id that nothing has. */
export const isId = (id: string) => z.uuid().safeParse(id).success

/** The rules that the database keeps. It decides, so two requests at once cannot both pass. */
export const mapDatabaseErrors = databaseErrors({
  products_slug_unique: () => conflict('SLUG_TAKEN', 'Another product has this slug'),
  variants_sku_unique: () => conflict('SKU_TAKEN', 'Another variant has this SKU'),
  reviews_one_each: () => conflict('REVIEWED_BEFORE', 'You have reviewed this product before'),
})
