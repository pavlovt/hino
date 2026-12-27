// The cart of an account, or of a cookie.
import { createHash, randomBytes } from 'node:crypto'
import { Injectable, inject, NotFoundException } from 'hinojs'
import { z } from 'zod'
import { Variants } from './catalogue.js'
import { CURRENCY } from './config.js'
import { Repository } from './database.js'
import { check, conflict, type Issue, invalid, isId, missing } from './errors.js'
import type { variants, vouchers } from './schema.js'

type Variant = typeof variants.$inferSelect
type Voucher = typeof vouchers.$inferSelect

/** The account when there is one, else the token of the cookie. */
export interface CartOwner {
  userId?: string | undefined
  token?: string | undefined
}

export type LineProblem = 'SOLD_OUT' | 'NOT_ENOUGH'
export type CartLine =
  | {
      kind: 'product'
      id: string
      variant: Variant
      quantity: number
      unitPrice: number
      total: number
      problem: LineProblem | null
    }
  | { kind: 'voucher'; id: string; code: string; label: string; total: number }

export interface Cart {
  lines: CartLine[]
  itemCount: number
  subtotal: number
  total: number
}

/** `Cart.lines` has 30 at most, and one of them can be the voucher. */
export const MAX_PRODUCT_LINES = 29
export const MAX_QUANTITY = 999
/** How long the cookie with the token stays, in seconds. */
export const CART_COOKIE_AGE = 30 * 24 * 60 * 60

const Quantity = z.number().int().min(0, 'It cannot be negative').max(MAX_QUANTITY, `${MAX_QUANTITY} at most`)
const AddedQuantity = Quantity.min(1, 'One at least')
const Changes = z.array(z.object({ lineId: z.string(), quantity: Quantity })).max(30, '30 changes at most')

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/** Zero or negative, and never more than the products cost. */
export const discountOf = (
  { percent, amount }: Pick<Voucher, 'percent' | 'amount'>,
  subtotal: number,
): number =>
  // `0 -`, since `-0` is another value for a test and for JSON.
  0 - Math.min(subtotal, amount ?? Math.round((subtotal * (percent ?? 0)) / 100))

export const labelOf = ({ percent, amount }: Pick<Voucher, 'percent' | 'amount'>): string =>
  amount === null ? `${percent}% off` : `${(amount / 100).toFixed(2)} ${CURRENCY} off`

const isUsedUp = ({ usesLeft }: Voucher) => usesLeft === 0

@Injectable()
class Lines extends Repository('cartLines') {}

@Injectable()
export class Vouchers extends Repository('vouchers') {}

@Injectable()
export class CartService extends Repository('carts') {
  private lines = inject(Lines)
  private vouchers = inject(Vouchers)
  private variants = inject(Variants)

  /** Undefined when nothing was put in it yet. */
  async find(owner: CartOwner): Promise<Cart | undefined> {
    const where = this.of(owner)
    const cart = where && (await this.findFirst({ where, columns: { id: true } }))
    return cart && this.view(cart.id)
  }

  /**
   * Adds to the line of the variant when there is one. `token` is there when the caller has got a new cart
   * without an account: it goes into the cookie.
   */
  async add(owner: CartOwner, variantId: string, quantity: number): Promise<{ cart: Cart; token?: string }> {
    check(AddedQuantity, quantity, 'quantity')
    return this.transaction(async () => {
      const variant = isId(variantId)
        ? await this.variants.findFirst({ where: { id: variantId }, with: { product: true } })
        : undefined
      if (!variant?.product.published) throw new NotFoundException('No such variant')
      const { id: cartId, token } = await this.own(owner)
      const lines = await this.lines.findMany({ where: { cartId } })
      const line = lines.find((each) => each.variantId === variantId)
      if (!line && lines.length >= MAX_PRODUCT_LINES) {
        throw conflict('CART_FULL', `A cart has ${MAX_PRODUCT_LINES} different products at most`)
      }
      const wanted = (line?.quantity ?? 0) + quantity
      if (wanted > variant.stock) throw conflict('SOLD_OUT', 'There are not that many left')
      check(Quantity, wanted, 'quantity')
      if (line) await this.lines.update(line.id, { quantity: wanted })
      else await this.lines.insert({ cartId, variantId, quantity })
      return { cart: await this.view(cartId), ...(token ? { token } : {}) }
    })
  }

  /**
   * All of the changes or none. A quantity over the stock is taken, and the line then has a `problem`:
   * the form of the cart sends every line, and one that has run out must not stop the others.
   */
  async change(owner: CartOwner, changes: { lineId: string; quantity: number }[]): Promise<Cart> {
    const wanted = check(Changes, changes, 'changes')
    return this.transaction(async () => {
      const cart = await this.locked(owner)
      if (!cart) throw new NotFoundException('No such line')
      const lines = await this.lines.findMany({ where: { cartId: cart.id } })
      const issues: Issue[] = []
      for (const [index, { lineId, quantity }] of wanted.entries()) {
        if (lineId === cart.voucherId) {
          if (quantity === 0) await this.update(cart.id, { voucherId: null })
          else issues.push({ path: `changes.${index}.quantity`, message: 'A voucher can only be removed' })
        } else if (!lines.some(({ id }) => id === lineId)) {
          throw new NotFoundException('No such line')
        } else if (quantity === 0) await this.lines.delete(lineId)
        else if (!(await this.lines.update(lineId, { quantity }))) throw new NotFoundException('No such line')
      }
      if (issues.length > 0) throw invalid(...issues)
      return this.view(cart.id)
    })
  }

  /** A cart has one voucher. Another one takes its place. */
  applyVoucher(owner: CartOwner, code: string): Promise<Cart> {
    return this.transaction(async () => {
      const cart = await this.locked(owner)
      if (!cart || !(await this.lines.exists({ cartId: cart.id }))) {
        throw conflict('CART_EMPTY', 'Put something in the cart first')
      }
      const voucher = await this.vouchers.findFirst({ where: { code: code.trim().toUpperCase() } })
      if (!voucher) throw missing('NO_SUCH_VOUCHER', 'There is no such voucher')
      if (isUsedUp(voucher)) throw conflict('VOUCHER_USED', 'The voucher has been used')
      await this.update(cart.id, { voucherId: voucher.id })
      return this.view(cart.id)
    })
  }

  /**
   * After a sign-in: what is in the cart of the cookie goes to the cart of the account, and the cart of
   * the cookie is deleted. Undefined when both were empty.
   */
  join(userId: string, token: string | undefined): Promise<Cart | undefined> {
    return this.transaction(async () => {
      const guest = token === undefined ? undefined : await this.locked({ token })
      if (guest) {
        const brought = await this.lines.findMany({
          where: { cartId: guest.id },
          with: { variant: true },
          orderBy: { added: 'asc' },
        })
        if (brought.length > 0) {
          const own = await this.own({ userId })
          const lines = await this.lines.findMany({ where: { cartId: own.id } })
          let room = MAX_PRODUCT_LINES - lines.length
          for (const { variantId, quantity, variant } of brought) {
            const line = lines.find((each) => each.variantId === variantId)
            if (line) {
              // Not over the stock. But a line that was over it already is not made smaller without a word:
              // it stays, and shows its problem.
              const sum = Math.min(line.quantity + quantity, variant.stock, MAX_QUANTITY)
              await this.lines.update(line.id, { quantity: Math.max(sum, line.quantity, quantity) })
            } else if (room > 0) {
              await this.lines.insert({ cartId: own.id, variantId, quantity })
              room--
            }
          }
          if (own.voucherId === null) await this.update(own.id, { voucherId: guest.voucherId })
        }
        await this.delete(guest.id)
      }
      const cart = await this.find({ userId })
      return cart && cart.lines.length > 0 ? cart : undefined
    })
  }

  /** The cart of an account, locked until the transaction ends. For the checkout. */
  async forOrder(userId: string) {
    const cart = await this.locked({ userId })
    if (!cart) return undefined
    const lines = await this.lines.findMany({
      where: { cartId: cart.id },
      orderBy: { added: 'asc' },
    })
    return { ...cart, lines }
  }

  /** The cart itself stays, with nothing in it. */
  async empty(cartId: string) {
    await this.lines.deleteMany({ cartId })
    await this.update(cartId, { voucherId: null })
  }

  private of({ userId, token }: CartOwner) {
    if (userId !== undefined) return { userId }
    return token === undefined ? undefined : { tokenHash: hash(token) }
  }

  /**
   * The row of the cart, locked: two changes of one cart run one after the other. The row is found first and
   * then locked, since the sign-in or a checkout may have the lock and delete it.
   */
  private async locked(owner: CartOwner) {
    const where = this.of(owner)
    const cart = where && (await this.findFirst({ where, columns: { id: true } }))
    return cart && this.findById(cart.id, { lock: 'update' })
  }

  /** The cart of the caller, locked. It is made when there is none. */
  private async own(owner: CartOwner): Promise<{ id: string; voucherId: string | null; token?: string }> {
    const cart = await this.locked(owner)
    if (cart) return cart
    if (owner.userId === undefined) {
      // Always a new token: the one that was sent may have been chosen by somebody else.
      const token = randomBytes(32).toString('base64url')
      return { ...(await this.insert({ tokenHash: hash(token) })), token }
    }
    await this.db.insert(this.table).values({ userId: owner.userId }).onConflictDoNothing()
    return (await this.locked(owner))!
  }

  private async view(id: string): Promise<Cart> {
    const { voucher, lines } = await this.findOrThrow({
      where: { id },
      with: {
        voucher: true,
        lines: { with: { variant: { with: { product: true } } }, orderBy: { added: 'asc' } },
      },
    })
    const sold = lines.map(({ id, quantity, variant: { product, ...variant } }) => {
      const stock = product.published ? variant.stock : 0
      return {
        kind: 'product' as const,
        id,
        variant,
        quantity,
        unitPrice: variant.price,
        total: variant.price * quantity,
        problem: stock === 0 ? ('SOLD_OUT' as const) : stock < quantity ? ('NOT_ENOUGH' as const) : null,
      }
    })
    const subtotal = sold.reduce((sum, { total }) => sum + total, 0)
    // A voucher that others have used up since counts no more, here and at the checkout.
    const discount = voucher && !isUsedUp(voucher) ? discountOf(voucher, subtotal) : 0
    return {
      lines: [
        ...sold,
        ...(voucher && !isUsedUp(voucher)
          ? [
              {
                kind: 'voucher' as const,
                id: voucher.id,
                code: voucher.code,
                label: labelOf(voucher),
                total: discount,
              },
            ]
          : []),
      ],
      itemCount: sold.reduce((sum, { quantity }) => sum + quantity, 0),
      subtotal,
      total: subtotal + discount,
    }
  }
}
