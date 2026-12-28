// `buildSchema` makes scalars that take every value. These functions make them strict: `scalars` of `graphql()`.
import { Kind, type ValueNode } from 'graphql'
import { BadRequestException } from 'hinojs'
import type { GraphqlScalar } from 'hinojs/graphql'

/** The largest that a column for money can hold. */
const MOST = 2 ** 31 - 1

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

export const scalars = {
  Money: {
    // The sum of a cart may be larger than what one column holds.
    serialize(value) {
      if (!Number.isSafeInteger(value)) throw new Error(`Not an amount of money: ${String(value)}`)
      return value
    },
    parseValue: money,
    // Without it `12.0` in the text of a query would be 12: `parseValue` gets the number, not how it was written.
    parseLiteral: (node: ValueNode) => money(node.kind === Kind.INT ? Number(node.value) : undefined),
  },
  DateTime: {
    serialize(value) {
      if (!(value instanceof Date)) throw new Error(`Not a Date: ${String(value)}`)
      return value.toISOString()
    },
    parseValue: moment,
  },
} satisfies Record<string, GraphqlScalar>
