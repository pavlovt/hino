// The home page and its form are a first proof that data flows. The real pages replace them.

import { redirect } from '@sveltejs/kit'
import { gql } from '#lib/gql.ts'
import { addToCart } from '#lib/operations/index.ts'
import { asForm, asPage } from '#lib/server/refusals.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, url }) => {
  const category = url.searchParams.get('category') || null
  const list = {
    $: { filter: { text: url.searchParams.get('q') || null }, first: 12 },
    items: { id: true, name: true, variants: { id: true, stock: true } },
  } as const
  const found = await gql
    .query(
      {
        category: category !== null && { $: { slug: category }, name: true, products: list },
        products: category === null && list,
      },
      { fetch, name: 'Home' },
    )
    .catch(asPage)
  return {
    title: found.category?.name ?? 'Products',
    products: (found.category?.products ?? found.products)?.items ?? [],
  }
}

export const actions: Actions = {
  add: async ({ fetch, request }) => {
    const form = await request.formData()
    try {
      // The cart's cookie of the answer goes to the browser: SvelteKit passes it on from `fetch`.
      await addToCart({ fetch }, { variantId: String(form.get('variantId')) })
    } catch (thrown) {
      return asForm(thrown)
    }
    redirect(303, '/')
  },
}
