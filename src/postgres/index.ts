// What PostgreSQL's errors mean over HTTP, from the codes of the driver. No driver and no ORM is imported
// here, so it is for Kysely, for `pg` itself and for another query builder that passes the driver's errors
// on. `databaseErrors()` of `hinojs/drizzle` is this one with the errors of its repository added.
import {
  BadRequestException,
  ConflictException,
  type ErrorMapper,
  type HttpException,
  ServiceUnavailableException,
} from '../http/exceptions.js'
import { suspicious } from '../http/suspicious.js'
import { driverError, inParameter, REFUSED } from './codes.js'

/**
 * The error for one constraint, by its name in the database: the detail of a `409`, or a
 * function that returns the error.
 */
export type ConstraintErrors = Record<string, string | ((error: unknown) => HttpException | Response)>

/**
 * An error mapper for `createApp({ mapError })`, for PostgreSQL. A unique, a foreign-key and an
 * exclusion violation become a `409` whose detail names no constraint and no SQL. A transaction that
 * PostgreSQL refused for a concurrent one becomes a `409`, and a query that a timeout stopped a `503`.
 * A parameter that is not a value of its type (an id that is too large, the character NUL) becomes a
 * `400`, with a warning in the log, because the application can have made it too. A check constraint is
 * a `409` only when it is named. Give a constraint its own error by name:
 * `databaseErrors({ users_email_unique: 'That email is already registered' })`.
 */
export function databaseErrors(constraints: ConstraintErrors = {}): ErrorMapper {
  return (error) => {
    const cause = driverError(error)
    // A transaction that lost to a concurrent one, after the retries that were asked for.
    if (cause && REFUSED.has(cause.code)) {
      return new ConflictException('Another request changed the same data at the same time. Try again.')
    }
    // 57014 query_canceled (a statement timeout), 55P03 lock_not_available (a lock timeout, NOWAIT).
    if (cause?.code === '57014' || cause?.code === '55P03') {
      return new ServiceUnavailableException('The database is busy. Try again.')
    }
    if (cause && inParameter(cause)) {
      const refused = new BadRequestException('A value is too large, or not of the form that is needed')
      suspicious.add(refused)
      return refused
    }
    // PostgreSQL: 23505 unique_violation, 23503 foreign_key_violation, 23514 check_violation,
    // 23P01 exclusion_violation.
    if (!cause || !['23505', '23503', '23514', '23P01'].includes(cause.code)) return undefined
    // Its own entries: a constraint may be named `constructor`.
    const own =
      cause.constraint !== undefined && Object.hasOwn(constraints, cause.constraint)
        ? constraints[cause.constraint]
        : undefined
    if (typeof own === 'function') return own(error)
    if (typeof own === 'string') return new ConflictException(own)
    // A check that nobody named here is one that the application should have made itself.
    if (cause.code === '23514') return undefined
    return new ConflictException(
      cause.code === '23505'
        ? 'A row with these values already exists'
        : cause.code === '23P01'
          ? 'These values conflict with those of another row'
          : 'The row refers to a row that does not exist, or other rows still refer to it',
    )
  }
}
