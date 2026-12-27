import { moreAfter, queryOf } from '#lib/account/urls.ts'
import { asAdminPage } from '#lib/admin/refusals.ts'
import { stockAction } from '#lib/admin/stock.ts'
import { adminProducts } from '#lib/operations/index.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, url }) => {
  const query = queryOf(url)
  const text = query.get('text')?.trim() ?? ''
  // Text that is no number would be refused as a whole request, so it is left out.
  const asked = query.get('maxStock') ?? ''
  const maxStock = /^\d{1,9}$/.test(asked) ? Number(asked) : undefined
  const shown = query.get('published') ?? ''
  const { admin } = await adminProducts(
    { fetch },
    {
      text: text || undefined,
      maxStock,
      published: shown === 'yes' ? true : shown === 'no' ? false : undefined,
      after: query.get('after') ?? undefined,
    },
  ).catch(asAdminPage(url))
  return {
    products: admin?.products,
    filter: { text, maxStock: maxStock ?? '', published: shown },
    query: query.toString(),
    more: moreAfter(url, admin?.products?.next),
    done: url.searchParams.get('done'),
  }
}

export const actions: Actions = { stock: stockAction }
