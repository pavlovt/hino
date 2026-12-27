// Compile-time checks of the operations as text, `src/lib/operations-tada/`. This file is type-checked by
// `pnpm typecheck` and never run. `operations.types.ts` says what the objects answer, written out by hand. Here the
// two sets are compared with each other, and each difference is listed.
import type * as objects from '../src/lib/operations/index.ts'
import type * as texts from '../src/lib/operations-tada/index.ts'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const same = <A, B>(_equal: Equal<A, B>) => {}
type Name = keyof typeof objects
type Operations = Record<Name, (...args: never[]) => unknown>
type Answer<Set extends Operations, N extends Name> = Awaited<ReturnType<Set[N]>>
type Variables<N extends Name> = Parameters<(typeof texts)[N]>[1]

// The same names.
same<keyof typeof texts, Name>(true)

// The same answers, for 29 of the 31.
type Different = {
  [N in Name]: Equal<Answer<typeof objects, N>, Answer<typeof texts, N>> extends true ? never : N
}[Name]
same<Different, 'addToCart' | 'adminProduct'>(true)

// A case of which nothing is asked is `{}` for the objects. Here it is an optional `__typename`, which the answer
// does not have.
type Added = NonNullable<Answer<typeof texts, 'addToCart'>['addToCart']>['lines'][number]
same<
  Added,
  { __typename?: 'ProductLine'; id: string; quantity: number } | { __typename?: 'VoucherLine' }
>(true)

// The object asks for a `__typename` that the text does not have: see TYPES.md.
type ObjectAdmin = NonNullable<Answer<typeof objects, 'adminProduct'>['admin']>
type TextAdmin = NonNullable<Answer<typeof texts, 'adminProduct'>['admin']>
same<keyof ObjectAdmin, '__typename' | 'product'>(true)
same<keyof TextAdmin, 'product'>(true)
same<ObjectAdmin['product'], TextAdmin['product']>(true)

// The list that the reference asks for in two places, and the text here in one: `map` knows all of its fields.
export const problems = ({ cart }: Answer<typeof texts, 'checkoutDetails'>) =>
  cart?.lines.map((line) => (line.__typename === 'ProductLine' ? line.problem : line.code))

// The variables: an input object with a list, and null against left out.
void ({ id: '1', changes: { badge: null } } satisfies Variables<'saveProduct'>)
void ({ category: 'shirts', filter: { text: 'a', maxPrice: null } } satisfies Variables<'catalogue'>)
const typo = { sku: 'A', price: '1' }
// @ts-expect-error: a price is a number
void ({ id: '1', changes: {}, variants: [typo] } satisfies Variables<'saveProduct'>)
// @ts-expect-error: a value that the enum does not have
void ({ sort: 'CHEAPEST' } satisfies Variables<'catalogue'>)
// @ts-expect-error: a variable that is needed
void ({} satisfies Variables<'orderDetails'>)
// @ts-expect-error: the function sets the flag itself
void ({ inCategory: true } satisfies Variables<'catalogue'>)

// gql.tada accepts null for a value with a default, and the server refuses it. The objects find this one.
void ({ filter: { inStock: null } } satisfies Variables<'catalogue'>)

export function reads({ product }: Answer<typeof texts, 'productDetails'>) {
  // @ts-expect-error: a field that the text did not ask for
  return product?.published
}
