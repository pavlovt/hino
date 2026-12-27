// Every field here is for an admin: the guard is on the class.
import type { Context } from 'hono'
import { App, inject, Roles, UseGuards } from 'hinojs'
import { RolesGuard } from 'hinojs/auth'
import { Mutation, Query, ResolveField, Resolver } from 'hinojs/graphql'
import { AdminService } from '../admin.js'
import { type OrderArgs, OrderService } from '../orders.js'
import { Rows } from '../rows.js'

@Resolver('Admin')
@UseGuards(RolesGuard)
@Roles('ADMIN')
export class AdminResolvers {
  private app = inject(App)
  private store = inject(AdminService)
  private everybodys = inject(OrderService)

  /** It has no values of its own: every field of it is a method here. */
  @Query()
  admin() {
    return {}
  }

  @ResolveField()
  products(_admin: object, args: Parameters<AdminService['products']>[0]) {
    return this.store.products(args)
  }

  @ResolveField()
  product(_admin: object, { id }: { id: string }) {
    return this.store.product(id)
  }

  @ResolveField()
  orders(_admin: object, args: OrderArgs) {
    return this.everybodys.all(args)
  }

  @ResolveField()
  order(_admin: object, { id }: { id: string }) {
    return this.everybodys.get(id)
  }

  @Mutation()
  createProduct({ input }: { input: Parameters<AdminService['createProduct']>[0] }, c: Context) {
    return this.written(c, this.store.createProduct(input))
  }

  @Mutation()
  updateProduct(
    { id, changes }: { id: string; changes: Parameters<AdminService['updateProduct']>[1] },
    c: Context,
  ) {
    return this.written(c, this.store.updateProduct(id, changes))
  }

  @Mutation()
  saveVariants(
    { productId, variants }: { productId: string; variants: Parameters<AdminService['saveVariants']>[1] },
    c: Context,
  ) {
    return this.written(c, this.store.saveVariants(productId, variants))
  }

  @Mutation()
  removePhoto({ id }: { id: string }, c: Context) {
    return this.written(c, this.store.removePhoto(id))
  }

  @Mutation()
  changeStock({ changes }: { changes: { variantId: string; by: number }[] }, c: Context) {
    return this.written(c, this.store.changeStock(changes))
  }

  @Mutation()
  shipOrder({ id }: { id: string }, c: Context) {
    return this.written(c, this.everybodys.ship(id))
  }

  /** The answer reads the rows anew. */
  private async written<T>(c: Context, work: Promise<T>): Promise<T> {
    const result = await work
    this.app.resolve(Rows, c).forget()
    return result
  }
}
