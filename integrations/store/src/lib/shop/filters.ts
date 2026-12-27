// The filters of the catalogue, read from the address of the page.
import { whole } from './forms.ts'

export const SORTS = [
  { value: 'NEWEST', label: 'Newest' },
  { value: 'PRICE_UP', label: 'Price, low to high' },
  { value: 'PRICE_DOWN', label: 'Price, high to low' },
  { value: 'RATING', label: 'Best rated' },
] as const

/** A price as it is typed, such as `12.50` or `12,50`, in cents. */
function cents(value: string): number | undefined {
  const found = /^\s*(\d{1,7})(?:[.,](\d{1,2}))?\s*$/.exec(value)
  return found ? Number(found[1]) * 100 + Number((found[2] ?? '').padEnd(2, '0')) : undefined
}

/**
 * The arguments of the catalogue, and what the form of the filters shows again. A value that cannot be used
 * is left out, and `problems` says so.
 */
export function readFilters(params: URLSearchParams) {
  const typed = {
    text: params.get('q') ?? '',
    min: params.get('min') ?? '',
    max: params.get('max') ?? '',
    rating: params.get('rating') ?? '',
    stock: params.has('stock'),
    sort: SORTS.find(({ value }) => value === params.get('sort'))?.value ?? ('NEWEST' as const),
  }
  const minPrice = cents(typed.min)
  const maxPrice = cents(typed.max)
  const rating = whole(typed.rating)
  const minRating = rating !== undefined && rating >= 1 && rating <= 5 ? rating : undefined
  const problems: string[] = []
  if (typed.min.trim() && minPrice === undefined) problems.push('"Price from" is not an amount.')
  if (typed.max.trim() && maxPrice === undefined) problems.push('"Price to" is not an amount.')
  const after = params.get('after')
  return {
    typed,
    problems,
    args: {
      sort: typed.sort,
      first: 12,
      filter: {
        ...(typed.text.trim() !== '' && { text: typed.text.trim() }),
        ...(minPrice !== undefined && { minPrice }),
        ...(maxPrice !== undefined && { maxPrice }),
        ...(minRating !== undefined && { minRating }),
        ...(typed.stock && { inStock: true }),
      },
      ...(after !== null && { after }),
    },
  }
}

/** The address of the next page: the same filters and sort, after the cursor. */
export function nextPage(query: string, after: string) {
  const next = new URLSearchParams(query)
  next.set('after', after)
  return `?${next}`
}

/** The address of the first page with the same filters. */
export function firstPage(query: string) {
  const first = new URLSearchParams(query)
  first.delete('after')
  return `?${first}`
}
