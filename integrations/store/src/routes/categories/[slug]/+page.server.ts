import { error } from '@sveltejs/kit'
import { catalogue } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import { readFilters } from '#lib/shop/filters.ts'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, params, url }) => {
  const { typed, problems, args } = readFilters(url.searchParams)
  const { category } = await catalogue({ fetch }, { ...args, category: params.slug }).catch(asPage)
  if (!category) error(404, 'There is no such category')
  return { typed, problems, category }
}
