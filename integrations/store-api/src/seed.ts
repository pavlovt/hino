// Made-up rows for development: enough for every page to show something. The start value is fixed, so each
// run makes the same store. Only the ids and the hash of the passwords differ.
import { Injectable, inject } from 'hinojs'
import { AccountService } from './account.js'
import { CartService, Vouchers } from './cart.js'
import { Categories, Photos, Variants } from './catalogue.js'
import { CheckoutService } from './checkout.js'
import { Database, Repository } from './database.js'
import { OrderService } from './orders.js'
import { PaymentService } from './payments.js'
import { ReviewService } from './reviews.js'
import type { VariantOption } from './schema.js'

export const seedAccounts = {
  customer: { name: 'Ada Byron', email: 'ada@example.com', password: 'correct horse battery' },
  admin: { name: 'Grace Admin', email: 'admin@example.com', password: 'correct horse battery' },
}

/** Numbers from 0 to 1 that are the same in each run (mulberry32). */
function numbers(start: number) {
  let state = start
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DAY = 24 * 60 * 60_000
const START = Date.UTC(2026, 11, 1)
const sizes = ['S', 'M', 'L', 'XL']
const colours = ['Blue', 'Green', 'Red', 'Sand']
const materials = ['Linen', 'Wool', 'Cotton', 'Oak', 'Steel', 'Canvas', 'Leather', 'Copper']

// Three at the top and five under them. The products are in the ones without children.
const tree: { name: string; things?: string[]; sized?: boolean; children?: typeof tree }[] = [
  {
    name: 'Clothes',
    children: [
      { name: 'Shirts', things: ['Shirt', 'Blouse', 'Polo'], sized: true },
      { name: 'Coats', things: ['Coat', 'Jacket', 'Parka'], sized: true },
      { name: 'Trousers', things: ['Trousers', 'Shorts', 'Jeans'], sized: true },
    ],
  },
  {
    name: 'Home',
    children: [
      { name: 'Kitchen', things: ['Pan', 'Bowl', 'Mug'] },
      { name: 'Lamps', things: ['Lamp', 'Lantern', 'Light'] },
    ],
  },
  { name: 'Bags', things: ['Backpack', 'Tote', 'Satchel'] },
]
const PRODUCTS = 60
const opinions: Record<number, string[]> = {
  5: ['Love it', 'Better than expected', 'Would buy again'],
  4: ['Good, with one small flaw', 'Solid', 'Nice for the price'],
  3: ['It is all right', 'As described, no more'],
  2: ['Not what I hoped for', 'Too thin'],
  1: ['It broke after a week'],
}
const reviewers = ['Ben', 'Cleo', 'Dan', 'Eve', 'Fay', 'Gus', 'Hana', 'Ivo', 'Jana', 'Kiril', 'Lena', 'Milo']

/** A picture without a file: the photos of the seed need no storage. */
const picture = (hue: number, name: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800"><rect width="800" height="800" fill="hsl(${hue} 45% 75%)"/><text x="400" y="420" font-size="56" font-family="sans-serif" text-anchor="middle">${name}</text></svg>`,
  )}`

@Injectable()
class Products extends Repository('products') {}
@Injectable()
class Users extends Repository('user') {}

@Injectable()
export class Seed {
  private database = inject(Database)
  private categories = inject(Categories)
  private products = inject(Products)
  private variants = inject(Variants)
  private photos = inject(Photos)
  private reviews = inject(ReviewService)
  private users = inject(Users)
  private vouchers = inject(Vouchers)
  private accounts = inject(AccountService)
  private carts = inject(CartService)
  private checkout = inject(CheckoutService)
  private orders = inject(OrderService)
  private payments = inject(PaymentService)

  /** False, and nothing is written, when the store has categories already. */
  async run(): Promise<boolean> {
    if (await this.categories.exists()) return false
    const sold = await this.database.transaction(() => this.catalogue())
    await this.people(sold)
    return true
  }

  private async catalogue(): Promise<{ id: string; price: number }[]> {
    const random = numbers(49)
    const below = (n: number) => Math.floor(random() * n)
    const one = <T>(of: readonly T[]) => of[below(of.length)]!

    const leaves: { id: string; things: string[]; sized: boolean }[] = []
    const plant = async (nodes: typeof tree, parentId: string | null) => {
      for (const [position, { name, things, sized = false, children = [] }] of nodes.entries()) {
        const description = `${name} that last.`
        const { id } = await this.categories.insert({
          name,
          slug: name.toLowerCase(),
          description,
          position,
          parentId,
        })
        if (things) leaves.push({ id, things, sized })
        await plant(children, id)
      }
    }
    await plant(tree, null)

    const authors = await this.users.insertMany(
      reviewers.map((name) => ({
        id: `seed-${name.toLowerCase()}`,
        name,
        email: `${name.toLowerCase()}@example.com`,
      })),
    )
    const sold: { id: string; price: number }[] = []
    for (let i = 0; i < PRODUCTS; i++) {
      const { id: categoryId, things, sized } = leaves[i % leaves.length]!
      const round = Math.floor(i / leaves.length)
      // Each pair of a material and a thing comes once: the two numbers go around at different speeds.
      const material = materials[round % materials.length]!
      const name = `${material} ${things[round % things.length]!.toLowerCase()}`
      const slug = name.replaceAll(' ', '-').toLowerCase()
      const { id: productId } = await this.products.insert({
        categoryId,
        name,
        slug,
        description: `A ${name.toLowerCase()} made to be used every day, and to be repaired when it needs it.`,
        badge: i >= PRODUCTS - 6 ? 'New' : random() < 0.1 ? 'Last chance' : null,
        // Two that only an admin sees.
        published: i % 30 !== 29,
        createdAt: new Date(START - (PRODUCTS - i) * DAY),
      })

      const price = 900 + below(120) * 100 + 90
      const choices: VariantOption[][] = sized
        ? colours.slice(0, 1 + below(3)).flatMap((colour) =>
            sizes.map((size) => [
              { name: 'Size', value: size },
              { name: 'Colour', value: colour },
            ]),
          )
        : random() < 0.5
          ? [[]]
          : colours.slice(0, 2 + below(3)).map((value) => [{ name: 'Colour', value }])
      const soldOut = i % 12 === 7
      const rows = await this.variants.insertMany(
        choices.map((options, n) => ({
          productId,
          sku: `S${String(i + 1).padStart(3, '0')}-${n + 1}`,
          price: price + (options[0]?.value === 'XL' ? 200 : 0),
          supplierPrice: Math.round(price * 0.4),
          stock: soldOut || random() < 0.15 ? 0 : 1 + below(30),
          options,
        })),
      )
      if (i % 30 !== 29) sold.push(...rows.filter(({ stock }) => stock >= 5))

      // One product without a photo, since a page has to show that too.
      const shots = i === 5 ? 0 : 1 + below(4)
      if (shots > 0) {
        await this.photos.insertMany(
          Array.from({ length: shots }, (_, n) => ({
            productId,
            url: picture((i * 37 + n * 20) % 360, name),
            alt: n === 0 ? name : `${name}, from another side`,
            width: 800,
            height: 800,
          })),
        )
      }

      // Written without the rule that the author has bought it: these people have no orders.
      const first = below(authors.length)
      const many = i === 0 ? authors.length : below(7)
      if (many > 0) {
        await this.reviews.insertMany(
          Array.from({ length: many }, (_, n) => {
            const rating = one([5, 5, 5, 4, 4, 4, 3, 3, 2, 1])
            return {
              productId,
              authorId: authors[(first + n) % authors.length]!.id,
              rating,
              title: one(opinions[rating]!),
              text:
                random() < 0.6 ? `I have had the ${name.toLowerCase()} for ${2 + below(20)} weeks now.` : '',
              createdAt: new Date(START + below(20) * DAY + n * 60_000),
            }
          }),
        )
      }
    }
    await this.vouchers.insertMany([
      { code: 'SPRING', percent: 10 },
      { code: 'FIVE', amount: 500 },
      { code: 'USED', amount: 500, usesLeft: 0 },
    ])
    return sold
  }

  /** Through the services, so that the orders keep all of their rules. */
  private async people(sold: { id: string; price: number }[]) {
    const visitor = { headers: new Headers(), address: 'seed' }
    const { viewer: admin } = await this.accounts.signUp(seedAccounts.admin, visitor)
    await this.users.update(admin.id, { role: 'ADMIN' })
    const { viewer: ada } = await this.accounts.signUp(seedAccounts.customer, visitor)

    const address = { name: ada.name, street: 'Vitosha 1', postcode: '1000', city: 'Sofia', country: 'BG' }
    for (const [i, state] of (['SHIPPED', 'PAID', 'CANCELLED', 'PAID', 'PENDING'] as const).entries()) {
      for (const { id } of [sold[i * 7]!, sold[i * 7 + 3]!])
        await this.carts.add({ userId: ada.id }, id, 1 + (i % 2))
      const cart = (await this.carts.find({ userId: ada.id }))!
      // No payment is started: how it ends is written below, and not a moment later.
      const input = { address, expectedTotal: cart.total, paymentToken: 'refused' }
      const { order } = await this.checkout.checkout(ada.id, input)
      if (state === 'CANCELLED') await this.orders.cancel(order.id, ada.id)
      if (state === 'PAID' || state === 'SHIPPED') {
        const payment = await this.payments.insert({ orderId: order.id, amount: order.total })
        await this.payments.settle(payment.id, 'SUCCEEDED')
      }
      if (state === 'SHIPPED') await this.orders.ship(order.id)
    }
    await this.carts.add({ userId: ada.id }, sold[1]!.id, 2)
  }
}
