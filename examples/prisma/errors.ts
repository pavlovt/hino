// What the database refuses, as HTTP errors. Prisma has codes of its own, so `databaseErrors()`,
// which reads PostgreSQL's, does not answer them.
import { BadRequestException, ConflictException, type ErrorMapper, NotFoundException } from 'hinojs'
import { Prisma } from './generated/client.js'

/** What `@prisma/adapter-pg` says of the driver's error: the constraint and PostgreSQL's code. */
interface DriverCause {
  originalCode?: string
  constraint?: { index?: string }
}

/** The answer for a unique constraint, by its name in the database. */
const taken: Record<string, string> = { users_email_key: 'That email is already registered' }

/** PostgreSQL's codes, as the codes that Prisma's model queries have for them. */
const raw: Record<string, string> = {
  '23505': 'P2002',
  '23503': 'P2003',
  '40001': 'P2034',
  '40P01': 'P2034',
  '22003': 'P2020',
}

export const prismaErrors: ErrorMapper = (error) => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return undefined
  const cause = (error.meta?.driverAdapterError as { cause?: DriverCause } | undefined)?.cause
  // A raw query's error is `P2010`, whatever happened. PostgreSQL's code says what did.
  const code = error.code === 'P2010' ? raw[cause?.originalCode ?? ''] : error.code
  switch (code) {
    case 'P2002': // unique
      return new ConflictException(
        taken[cause?.constraint?.index ?? ''] ?? 'A row with these values already exists',
      )
    case 'P2003': // foreign key
      return new ConflictException(
        'The row refers to a row that does not exist, or other rows still refer to it',
      )
    case 'P2025': // an update or a delete found no row
      return new NotFoundException('No such record')
    case 'P2034': // a write conflict or a deadlock
      return new ConflictException('Another request changed the same data at the same time. Try again.')
    // A number that is too large for its column. It is also the code of a number that the server
    // computed, such as `{ increment: 1 }` on a full column, where the client is not at fault.
    case 'P2020':
      return new BadRequestException('A value is too large, or not of the form that is needed')
    default:
      // What Prisma has no code for keeps PostgreSQL's: 22021 is the character NUL in a text.
      if (cause?.originalCode === '22021') return new BadRequestException('A text has the character NUL')
      return undefined
  }
}
