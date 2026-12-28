import { expect, test, vi } from 'vitest'
import { defineMessages } from '../src/i18n/index.js'

const en = { files: { one: '{count} file', other: '{count} files' } } as const

test('a plural form that is no text stops the boot, and not the request that needs it', () => {
  const translated = { files: { one: 1, other: '{count} Dateien' } } as unknown as typeof en
  expect(() => defineMessages('en', en, { de: translated })).toThrow(
    "files has a form 'one', which is not a string",
  )
})

test('date() without options makes one formatter for a language', () => {
  const messages = defineMessages('en', en, {})
  const made = vi.spyOn(Intl, 'DateTimeFormat')
  const t = messages.translator('en')
  const day = new Date('2026-03-05T12:00:00Z')
  expect([t.date(day), t.date(day)]).toEqual(['3/5/2026', '3/5/2026'])
  expect(made).toHaveBeenCalledTimes(1)
  expect(t.date(day, { month: 'long' })).toBe('March')
  expect(made).toHaveBeenCalledTimes(2)
  made.mockRestore()
})
