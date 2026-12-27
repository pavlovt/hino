// The cart, the checkout and the orders of a customer.
import type { Context } from 'hono'
import { App, inject, Public, UseGuards } from 'hinojs'
import { SignedIn } from 'hinojs/auth'
import { Mutation, Query, ResolveField, Resolver } from 'hinojs/graphql'
import { Caller } from '../caller.js'
import { type Cart, CartService } from '../cart.js'
import { type Checkout, type CheckoutInput, CheckoutService } from '../checkout.js'
import { OrderMails } from '../mails.js'
import { type Order, OrderService } from '../orders.js'
import { Rows } from '../rows.js'

@Resolver('Cart')
export class CartResolvers {
  private carts = inject(CartService)
  private caller = inject(Caller)

  @Query()
  @Public()
  async cart(_args: unknown, c: Context) {
    return this.carts.find(await this.caller.cartOwner(c))
  }

  @Mutation()
  @Public()
  async addToCart({ variantId, quantity }: { variantId: string; quantity: number }, c: Context) {
    const { cart, token } = await this.carts.add(await this.caller.cartOwner(c), variantId, quantity)
    if (token !== undefined) this.caller.keepCart(c, token)
    return cart
  }

  @Mutation()
  @Public()
  async changeCart({ changes }: { changes: { lineId: string; quantity: number }[] }, c: Context) {
    return this.carts.change(await this.caller.cartOwner(c), changes)
  }

  @Mutation()
  @Public()
  async applyVoucher({ code }: { code: string }, c: Context) {
    return this.carts.applyVoucher(await this.caller.cartOwner(c), code)
  }

  /** `__typename` tells GraphQL which type of the interface each line is. */
  @ResolveField()
  lines({ lines }: Cart) {
    return lines.map((line) => ({
      __typename: line.kind === 'product' ? 'ProductLine' : 'VoucherLine',
      ...line,
    }))
  }
}

@Resolver('Checkout')
@UseGuards(SignedIn)
export class CheckoutResolvers {
  private app = inject(App)
  private checkouts = inject(CheckoutService)
  private customers = inject(OrderService)
  private mails = inject(OrderMails)
  private caller = inject(Caller)

  @Mutation()
  async checkout({ input }: { input: CheckoutInput }, c: Context) {
    const checkout = await this.checkouts.checkout(await this.caller.require(c), input)
    this.app.resolve(Rows, c).forget()
    await this.mails.placed(checkout.order)
    return checkout
  }

  /** What went wrong with the payment is the error of this field, and the order beside it is answered. */
  @ResolveField()
  payment({ payment, paymentError }: Checkout) {
    if (paymentError !== undefined) throw paymentError
    return payment
  }

  @Mutation()
  async payOrder({ id, paymentToken }: { id: string; paymentToken: string }, c: Context) {
    return this.customers.pay(id, await this.caller.require(c), paymentToken)
  }

  @Mutation()
  async cancelOrder({ id }: { id: string }, c: Context) {
    const order = await this.customers.cancel(id, await this.caller.require(c))
    this.app.resolve(Rows, c).forget()
    return order
  }
}

@Resolver('OrderItem')
export class OrderItemResolvers {
  private app = inject(App)

  /** Null when it is not sold any more, also for a product that is not published now. */
  @ResolveField()
  async product({ productId }: Order['items'][number], _args: unknown, c: Context) {
    const product = productId === null ? undefined : await this.app.resolve(Rows, c).products.get(productId)
    return product?.published ? product : null
  }
}
