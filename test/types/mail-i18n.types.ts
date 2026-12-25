import { defineMessages } from '../../src/i18n/index.js'
import type { Mailer } from '../../src/mail/index.js'

const en = {
  plain: 'Hi',
  hello: 'Hello, {name}',
  items: { one: '{count} of {what}', other: '{count}' },
} as const
const messages = defineMessages('en', en, {
  de: { plain: 'Hi', hello: 'Hallo, {name}', items: { other: '{count}' } },
})
const { t } = messages.translator('de')

export function types(mailer: Mailer) {
  t('plain')
  t('hello', { name: 'Ann' })
  t('items', { count: 1, what: 'x' })
  // @ts-expect-error there is no such key
  t('nope')
  // @ts-expect-error the parameter is missing
  t('hello')
  // @ts-expect-error the parameter has another name
  t('hello', { nmae: 'Ann' })
  // @ts-expect-error a plural needs a number as count
  t('items', { what: 'x' })
  // @ts-expect-error a message without parameters takes none
  t('plain', { name: 'x' })
  // @ts-expect-error a key that a language lacks
  defineMessages('en', en, { de: { plain: 'Hi', hello: 'Hallo' } })
  // @ts-expect-error a plural in the source is one in every language
  defineMessages('en', en, { de: { plain: 'Hi', hello: 'Hallo', items: 'x' } })

  // @ts-expect-error a path is not an attachment
  mailer.send({ to: 'a@b.example', subject: 's', text: 't', attachments: [{ filename: 'f', path: '/x' }] })
}
