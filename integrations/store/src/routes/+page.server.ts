// The home page and its form are a first proof that data flows. The real pages replace them.
import { QueryError, query } from '#lib/api.ts'
import { fail, redirect } from '@sveltejs/kit'
import addToCart from '../../../store-api/operations/AddToCart.graphql?raw'
import type { Actions, PageServerLoad } from './$types'

const products = `
  query Home($text: String, $category: String! = "", $inCategory: Boolean!) {
    category(slug: $category) @include(if: $inCategory) {
      name
      products(filter: { text: $text }, first: 12) { items { ...Listed } }
    }
    products(filter: { text: $text }, first: 12) @skip(if: $inCategory) { items { ...Listed } }
  }

  fragment Listed on Product {
    id
    name
    variants { id stock }
  }
`

// TEMPORARY: written by hand until the typed client gives the types.
interface Product {
  id: string
  name: string
  variants: { id: string; stock: number }[]
}
interface Home {
  category?: { name: string; products: { items: Product[] } } | null
  products?: { items: Product[] }
}

export const load: PageServerLoad = async ({ fetch, url }) => {
  const category = url.searchParams.get('category') ?? ''
  const text = url.searchParams.get('q') || null
  const data = await query<Home>(fetch, products, { text, category, inCategory: category !== '' })
  return {
    title: data.category?.name ?? 'Products',
    products: (data.category?.products ?? data.products)?.items ?? [],
  }
}

export const actions: Actions = {
  add: async ({ fetch, request }) => {
    const form = await request.formData()
    try {
      // The cart's cookie of the answer goes to the browser: SvelteKit passes it on from `fetch`.
      await query(fetch, addToCart, { variantId: String(form.get('variantId')) })
    } catch (error) {
      if (!(error instanceof QueryError)) throw error
      return fail(400, { message: error.message })
    }
    redirect(303, '/')
  },
}
