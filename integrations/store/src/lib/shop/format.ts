// How the shop writes money, dates, stars and the options of a variant.

/** An amount of the store is whole cents: 1290 is €12.90 where the currency is EUR. */
export const formatMoney = (cents: number, currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).format(cents / 100)

/** In UTC, so that the server and the browser write the same day. */
export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso))

/** With the time of day, for an order. */
export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(
    new Date(iso),
  )

export const formatRating = (rating: number) => `${Number(rating.toFixed(1))} of 5 stars`

/** "Size: M, Colour: Blue". Empty for a product with one variant only. */
export const formatOptions = (options: readonly { name: string; value: string }[]) =>
  options.map(({ name, value }) => `${name}: ${value}`).join(', ')
