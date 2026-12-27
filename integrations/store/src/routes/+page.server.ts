import { redirect } from '@sveltejs/kit'
import { home } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, url }) => {
  // The search box and the category links of the header send their values here.
  const text = url.searchParams.get('q')
  if (text !== null) redirect(303, `/search?${new URLSearchParams({ q: text })}`)
  const category = url.searchParams.get('category')
  if (category) redirect(303, `/categories/${encodeURIComponent(category)}`)
  return home({ fetch }).catch(asPage)
}
