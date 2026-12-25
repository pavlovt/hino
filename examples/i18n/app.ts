/**
 * Messages in the caller's language: typed keys, plurals, zod's validation messages, and a
 * cached value that is kept once for each language.
 */
import { Controller, createApp, Get, type Input, inject, Post } from 'hinojs'
import { Cache, cache } from 'hinojs/cache'
import { defineMessages, i18n } from 'hinojs/i18n'
import { z } from 'zod'

// The source of the keys and of their parameters: `as const` keeps both.
const en = {
  greeting: 'Hello, {name}',
  cart: { one: '{count} item in your cart', other: '{count} items in your cart' },
  'name.taken': 'That name is taken',
} as const

// A key left out here does not compile.
export const messages = defineMessages('en', en, {
  de: {
    greeting: 'Hallo, {name}',
    cart: { one: '{count} Artikel im Warenkorb', other: '{count} Artikel im Warenkorb' },
    'name.taken': 'Dieser Name ist vergeben',
  },
})

// A custom message that is a key is translated, with any schema library.
const Register = { body: z.object({ name: z.string().refine((name) => name !== 'admin', 'name.taken') }) }

@Controller('/')
export class Shop {
  private cache = inject(Cache)

  @Get('/greeting')
  greeting() {
    return { text: messages.current().t('greeting', { name: 'Ann' }) }
  }

  @Get('/cart')
  cart() {
    const { t, language } = messages.current()
    // What is kept holds translated text, so the language is a part of its key.
    return this.cache.getOrSet(`cart-label:${language}`, () => ({ label: t('cart', { count: 2 }) }), {
      ttl: 60_000,
    })
  }

  @Post('/register', Register)
  register({ body }: Input<typeof Register>) {
    return body
  }
}

export function build() {
  return createApp({
    controllers: [Shop],
    plugins: [cache(), i18n(messages, { zodLocales: { de: z.locales.de() } })],
  })
}
