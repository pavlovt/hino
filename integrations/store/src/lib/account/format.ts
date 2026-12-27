// Money as the shop writes it. An order has a time of day beside its date, which the shop does not show.
export { formatMoney as money } from '#lib/shop/format.ts'

// A time zone of its own would differ between the server and the browser.
export const dateTime = (at: string) =>
  new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(
    new Date(at),
  )
