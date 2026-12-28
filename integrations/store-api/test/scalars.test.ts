import { buildSchema, Kind } from 'graphql'
import { graphqlCost } from 'hinojs/graphql'
import { expect, test } from 'vitest'
import { scalars } from '../src/scalars.js'

const { Money, DateTime } = scalars

/** A query with `time` written in it. `graphqlCost()` reads it with the scalars, as the endpoint does. */
const written = (time: string) => () =>
  graphqlCost(buildSchema('scalar DateTime type Query { at(time: DateTime!): Int }'), `{ at(time: ${time}) }`, {
    scalars: { DateTime },
  })

test('Money', () => {
  expect(Money.parseValue(1290)).toBe(1290)
  expect(Money.parseLiteral({ kind: Kind.INT, value: '-1290' })).toBe(-1290)
  expect(Money.serialize(3_000_000_000)).toBe(3_000_000_000)
  for (const wrong of [12.5, '1290', null, Number.NaN, 2 ** 31]) {
    expect(() => Money.parseValue(wrong)).toThrow('Money is')
  }
  for (const wrong of [12.5, '1290', undefined]) expect(() => Money.serialize(wrong)).toThrow('Not an amount')
  expect(() => Money.parseLiteral({ kind: Kind.FLOAT, value: '12.0' })).toThrow('Money is')
})

test('DateTime', () => {
  const moment = '2026-12-27T09:30:00.000Z'
  expect(DateTime.parseValue(moment)).toEqual(new Date(moment))
  expect(DateTime.parseValue('2026-12-27T11:30:00+02:00')).toEqual(new Date(moment))
  expect(written('"2026-12-27T11:30:00+02:00"')).not.toThrow()
  expect(DateTime.serialize(new Date(moment))).toBe(moment)
  for (const wrong of [
    '2026-12-27',
    'soon',
    '2026-02-31T09:30:00Z',
    '2026-13-01T09:30:00Z',
    '2026-12-27T25:00:00Z',
    1,
  ]) {
    expect(() => DateTime.parseValue(wrong), String(wrong)).toThrow('DateTime is')
  }
  expect(written('1')).toThrow('DateTime is')
  expect(written('"2026-02-31T09:30:00Z"')).toThrow('DateTime is')
  expect(() => DateTime.serialize(moment)).toThrow('Not a Date')
  expect(() => DateTime.serialize(new Date('x'))).toThrow()
})
