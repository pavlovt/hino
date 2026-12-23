import { expect, test } from 'vitest'
import { expected, result } from './fixture.js'

test('standard decorators and metadata work under Vitest', () => {
  expect(result).toBe(expected)
})
