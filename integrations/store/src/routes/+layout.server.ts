import { query } from '#lib/api.ts'
import document from '../../../store-api/operations/Layout.graphql?raw'
import type { LayoutServerLoad } from './$types'

// TEMPORARY: written by hand until the typed client gives the types.
interface Category {
  slug: string
  name: string
}
interface Layout {
  viewer: { name: string; role: 'CUSTOMER' | 'ADMIN' } | null
  cart: { itemCount: number } | null
  categories: (Category & { children: Category[] })[]
}

// A server load: see "Where queries run" in TRIAL.md.
export const load: LayoutServerLoad = async ({ fetch }) => ({
  layout: await query<Layout>(fetch, document),
})
