import { chosenStates } from '#lib/account/states.ts'
import { moreAfter } from '#lib/account/urls.ts'
import { asAdminPage } from '#lib/admin/refusals.ts'
import { adminOrders } from '#lib/operations/index.ts'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, url }) => {
  const chosen = chosenStates(url)
  // Without a choice the operation asks for the orders that are to be shipped.
  const status = chosen.length > 0 ? chosen : undefined
  const { admin } = await adminOrders(
    { fetch },
    { status, after: url.searchParams.get('after') ?? undefined },
  ).catch(asAdminPage(url))
  return {
    status: status ?? ['PAID'],
    unpaid: admin?.unpaid?.total ?? 0,
    toShip: admin?.toShip?.total ?? 0,
    orders: admin?.orders,
    more: moreAfter(url, admin?.orders?.next),
  }
}
