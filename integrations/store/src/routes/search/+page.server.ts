import { catalogue, suggestions } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import { readFilters } from '#lib/shop/filters.ts'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, url }) => {
  const { typed, problems, args } = readFilters(url.searchParams)
  const text = typed.text.trim()
  // The categories of a name come from the suggestions. The products come as in the catalogue, with pages.
  const [{ products }, suggested] = await Promise.all([
    catalogue({ fetch }, args).catch(asPage),
    text ? suggestions({ fetch }, { text }).catch(asPage) : undefined,
  ])
  const categories = (suggested?.suggestions ?? []).filter((found) => found.__typename === 'Category')
  return { typed, problems, products, categories }
}
