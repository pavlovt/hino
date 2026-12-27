// `buildSchema` makes scalars that take every value. These functions make them strict.
import { type GraphQLScalarType, type GraphQLSchema, Kind, type ValueNode } from 'graphql'
import { BadRequestException } from 'hinojs'

/** The largest that a column for money can hold. */
const MOST = 2 ** 31 - 1

interface Scalar {
  /** For a value that a resolver returned. What it throws is a fault of the store, and only in the log. */
  serialize(value: unknown): unknown
  /** For a variable. What it throws is told to the client, since it is one of Hino's exceptions. */
  parseValue(value: unknown): unknown
  /** For a value that is written in the query. */
  parseLiteral(node: ValueNode): unknown
}

const refused = (what: string) => new BadRequestException(what)

const money = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw refused('Money is a whole number of cents, such as 1290')
  }
  if (Math.abs(value) > MOST) throw refused(`Money is ${MOST} at most`)
  return value
}

const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/
const moment = (value: unknown): Date => {
  const date = typeof value === 'string' && MOMENT.test(value) ? new Date(value) : undefined
  // `Date` takes the 31st of February for the 3rd of March, so the day is compared.
  const day = typeof value === 'string' ? value.slice(0, 10) : ''
  if (!date || Number.isNaN(date.getTime()) || new Date(day).toISOString().slice(0, 10) !== day) {
    throw refused('DateTime is ISO 8601 text with its zone, such as 2026-12-27T09:30:00.000Z')
  }
  return date
}

export const scalars: Record<string, Scalar> = {
  Money: {
    // The sum of a cart may be larger than what one column holds.
    serialize(value) {
      if (!Number.isSafeInteger(value)) throw new Error(`Not an amount of money: ${String(value)}`)
      return value
    },
    parseValue: money,
    parseLiteral: (node) => money(node.kind === Kind.INT ? Number(node.value) : undefined),
  },
  DateTime: {
    serialize(value) {
      if (!(value instanceof Date)) throw new Error(`Not a Date: ${String(value)}`)
      return value.toISOString()
    },
    parseValue: moment,
    parseLiteral: (node) => moment(node.kind === Kind.STRING ? node.value : undefined),
  },
}

/** Gives the scalars of a schema of `buildSchema` their functions. All three: see FOUND.md, "Scalars". */
export function withScalars(schema: GraphQLSchema): GraphQLSchema {
  for (const [name, functions] of Object.entries(scalars)) {
    const type = schema.getType(name) as GraphQLScalarType | undefined
    if (!type) throw new Error(`The schema has no scalar ${name}`)
    Object.assign(type, functions)
  }
  return schema
}
