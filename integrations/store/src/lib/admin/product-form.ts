// The form of a product: what it shows, and what it sends read back into the arguments of the mutations.
import type { Refusal } from '#lib/gql.ts'
import type { adminProduct } from '#lib/operations/admin.ts'

type Answer = Awaited<ReturnType<typeof adminProduct>>
export type Product = NonNullable<NonNullable<Answer['admin']>['product']>
export type Categories = Answer['categories']

/** A variant as the fields of the form have it: everything is text. */
export interface Row {
  id: string
  sku: string
  price: string
  options: { name: string; value: string }[]
  /** What the form had when it was made, to find the rows that were changed. */
  was: string
}

export interface Values {
  name: string
  slug: string
  description: string
  badge: string
  categoryId: string
  published: boolean
  variants: Row[]
}

const given = ({ name, value }: Row['options'][number]) => name.trim() !== '' || value.trim() !== ''

const signatureOf = ({ sku, price, options }: Pick<Row, 'sku' | 'price' | 'options'>) =>
  JSON.stringify([sku.trim(), price.trim(), options.filter(given).map((o) => [o.name.trim(), o.value.trim()])])

/** An empty row, with the names of the options that the other variants have. */
export function emptyRow(names: string[] = []): Row {
  // Two pairs where none is known, such as for a size and a colour.
  const options = (names.length > 0 ? names : ['', '']).map((name) => ({ name, value: '' }))
  return { id: '', sku: '', price: '', options, was: '' }
}

export function valuesOf(product: Product): Values {
  const variants = product.variants.map(({ id, sku, price, options }) => {
    const row = { sku, price: (price / 100).toFixed(2), options: options.map((option) => ({ ...option })) }
    // One pair more than there is, for a new option.
    if (row.options.length < 3) row.options.push({ name: '', value: '' })
    return { ...row, id, was: signatureOf(row) }
  })
  return {
    name: product.name,
    slug: product.slug,
    description: product.description,
    badge: product.badge ?? '',
    categoryId: product.category.id,
    published: product.published,
    variants: [...variants, emptyRow(product.variants[0]?.options.map((option) => option.name))],
  }
}

export function readForm(form: FormData): Values {
  const text = (name: string) => String(form.get(name) ?? '').replaceAll('\r\n', '\n')
  const variants: Row[] = []
  for (let i = 0; form.has(`v.${i}.sku`); i++) {
    const options: Row['options'] = []
    for (let k = 0; form.has(`v.${i}.option.${k}.name`); k++) {
      options.push({ name: text(`v.${i}.option.${k}.name`), value: text(`v.${i}.option.${k}.value`) })
    }
    variants.push({
      id: text(`v.${i}.id`),
      sku: text(`v.${i}.sku`),
      price: text(`v.${i}.price`),
      was: text(`v.${i}.was`),
      options,
    })
  }
  return {
    name: text('name'),
    slug: text('slug'),
    description: text('description'),
    badge: text('badge'),
    categoryId: text('categoryId'),
    published: form.has('published'),
    variants,
  }
}

/** The rows to send: new ones with something in them, and those that were changed. `at` is where each was. */
export function changedVariants(rows: Row[]) {
  const sent = rows
    .map((row, at) => ({ row, at }))
    .filter(({ row }) =>
      row.id
        ? signatureOf(row) !== row.was
        : row.sku.trim() !== '' || row.price.trim() !== '' || row.options.some((o) => o.value.trim() !== ''),
    )
  const amount = /^\s*\d{1,7}([.,]\d{1,2})?\s*$/
  return {
    at: sent.map(({ at }) => at),
    issues: sent
      .filter(({ row }) => !amount.test(row.price))
      .map(({ at }) => ({ path: `variants.${at}.price`, message: 'Give a price such as 12.90' })),
    variants: sent.map(({ row }) => ({
      id: row.id || undefined,
      sku: row.sku,
      price: Math.round(Number(row.price.replace(',', '.')) * 100),
      options: row.options.filter(given),
    })),
  }
}

/** The paths of the back end as the form names its values: `variants.2.sku`, with the row in the form. */
export const atRows = (issues: Refusal['issues'], at: number[]) =>
  issues.map(({ path, message }) => ({
    message,
    path: path
      .replace(/^(input|changes)\./, '')
      .replace(/^variants\.(\d+)/, (_, sent: string) => `variants.${at[Number(sent)]}`),
  }))
