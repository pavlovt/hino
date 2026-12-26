import { ConflictException, Controller, createApp, Get, type Input, Post } from 'hinojs'
import { defineMessages, i18n } from 'hinojs/i18n'
import { z } from 'zod'

const en = {
  greeting: 'Hello, {name}!',
  cart: { one: '{count} item in your cart', other: '{count} items in your cart' },
  'name.short': 'The name is too short',
  'name.taken': 'That name is taken',
} as const

const messages = defineMessages('en', en, {
  de: {
    greeting: 'Hallo, {name}!',
    cart: { one: '{count} Artikel im Warenkorb', other: '{count} Artikel im Warenkorb' },
    'name.short': 'Der Name ist zu kurz',
    'name.taken': 'Dieser Name ist vergeben',
  },
  bg: {
    greeting: 'Здравей, {name}!',
    cart: { one: '{count} продукт в количката', other: '{count} продукта в количката' },
    'name.short': 'Името е твърде кратко',
    'name.taken': 'Това име е заето',
  },
})

const greet = { query: z.object({ name: z.string() }) }
const cart = { query: z.object({ items: z.coerce.number().int().min(0) }) }
const add = { body: z.object({ name: z.string().min(3, 'name.short') }) }

@Controller()
class ShopController {
  @Get('greeting', greet)
  greet({ query }: Input<typeof greet>) {
    return { text: messages.current().t('greeting', { name: query.name }) }
  }
  @Get('cart', cart)
  cart({ query }: Input<typeof cart>) {
    return { text: messages.current().t('cart', { count: query.items }) }
  }
  @Post('names', add)
  add({ body }: Input<typeof add>) {
    if (body.name === 'admin') throw new ConflictException(messages.current().t('name.taken'))
    return { name: body.name }
  }
}

export async function build() {
  return createApp({ controllers: [ShopController], plugins: [i18n(messages)] })
}
