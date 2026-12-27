import { catalogue } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import { readFilters } from '#lib/shop/filters.ts'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, url }) => {
  const { typed, problems, args } = readFilters(url.searchParams)
  const { products } = await catalogue({ fetch }, args).catch(asPage)
  return { typed, problems, products }
}
