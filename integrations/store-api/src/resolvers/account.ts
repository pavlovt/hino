import type { Context } from 'hono'
import { App, clientAddress, inject, Public, UseGuards } from 'hinojs'
import { SignedIn } from 'hinojs/auth'
import { Mutation, Query, ResolveField, Resolver } from 'hinojs/graphql'
import { AccountService, type Viewer } from '../account.js'
import { Caller } from '../caller.js'
import { type OrderArgs, OrderService } from '../orders.js'
import { ReviewService } from '../reviews.js'
import { Rows } from '../rows.js'

@Resolver()
export class AccountResolvers {
  private app = inject(App)
  private accounts = inject(AccountService)
  private reviews = inject(ReviewService)
  private caller = inject(Caller)

  /** Null without a sign-in, and no error: the header of every page asks for it. */
  @Query()
  @Public()
  async viewer(_args: unknown, c: Context) {
    const id = await this.caller.userId(c)
    return id === undefined ? null : this.accounts.viewer(id)
  }

  @Mutation()
  @Public()
  async signUp({ input }: { input: Parameters<AccountService['signUp']>[0] }, c: Context) {
    const entered = await this.accounts.signUp(input, this.caller.visitor(c, clientAddress(c)))
    this.caller.entered(c, entered)
    return entered
  }

  @Mutation()
  @Public()
  async signIn({ email, password }: { email: string; password: string }, c: Context) {
    const visitor = this.caller.visitor(c, clientAddress(c))
    const entered = await this.accounts.signIn(email, password, visitor)
    this.caller.entered(c, entered)
    return entered
  }

  @Mutation()
  @Public()
  async signOut(_args: unknown, c: Context) {
    const { cookies } = await this.accounts.signOut(c.req.raw.headers)
    this.caller.left(c, cookies)
    return true
  }

  @Mutation()
  @UseGuards(SignedIn)
  async addReview({ input }: { input: Parameters<ReviewService['add']>[1] }, c: Context) {
    const review = await this.reviews.add(await this.caller.require(c), input)
    this.app.resolve(Rows, c).forget()
    return review
  }
}

@Resolver('Viewer')
export class ViewerResolvers {
  private accounts = inject(AccountService)
  private customers = inject(OrderService)

  @ResolveField()
  lastAddress({ id }: Viewer) {
    return this.accounts.lastAddress(id)
  }

  @ResolveField()
  orders({ id }: Viewer, args: OrderArgs) {
    return this.customers.ofCustomer(id, args)
  }

  /** NOT_FOUND also for an order of somebody else. */
  @ResolveField()
  order({ id }: Viewer, args: { id: string }) {
    return this.customers.get(args.id, id)
  }
}
