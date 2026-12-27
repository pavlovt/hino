import type { Context } from 'hono'
import { inject, NotFoundException, Public } from 'hinojs'
import { EventBus } from 'hinojs/events'
import { feed, Resolver, Subscription } from 'hinojs/graphql'
import { CatalogueService } from '../catalogue.js'
import { StockChanged } from '../stock.js'

@Resolver()
export class StockResolvers {
  private bus = inject(EventBus)
  private catalogue = inject(CatalogueService)

  /** It listens first and reads then, so a change between the two is not lost. */
  @Subscription()
  @Public()
  async *stockChanged({ productId }: { productId: string }, c: Context) {
    const changes = feed<{ productIds: string[] }>(c, (push) => this.bus.on(StockChanged, push))
    yield await this.now(productId)
    for await (const { productIds } of changes) {
      if (productIds.includes(productId)) yield await this.now(productId)
    }
  }

  /** Asked each time, since an admin may have taken the product out of the store meanwhile. */
  private async now(productId: string) {
    if (!(await this.catalogue.exists(productId))) throw new NotFoundException('No such product')
    return (await this.catalogue.variantsOf([productId])).get(productId) ?? []
  }
}
