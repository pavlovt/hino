// The form action that changes the stock of several variants: a field `by:<variant id>` for each.
import { fail, type RequestEvent, redirect } from '@sveltejs/kit'
import { queryOf } from '#lib/account/urls.ts'
import { changeStock } from '#lib/operations/index.ts'
import { adminRefusal } from './refusals.ts'

export async function stockAction({ fetch, request, url }: Pick<RequestEvent, 'fetch' | 'request' | 'url'>) {
  const stock: Record<string, string> = {}
  for (const [name, value] of await request.formData()) {
    const by = String(value).trim()
    if (name.startsWith('by:') && by !== '') stock[name.slice('by:'.length)] = by
  }
  const refuse = (status: number, message: string) => fail(status, { message, issues: [], stock })
  if (Object.values(stock).some((by) => !/^[+-]?\d{1,8}$/.test(by))) {
    return refuse(422, 'Give each change as a whole number, such as 5 or -2')
  }
  const changes = Object.entries(stock)
    .map(([variantId, by]) => ({ variantId, by: Number(by) }))
    .filter(({ by }) => by !== 0)
  if (changes.length === 0) return refuse(422, 'Give a change for one variant at least')

  try {
    // All of the changes or none.
    await changeStock({ fetch }, { changes })
  } catch (thrown) {
    const { status, refusal } = adminRefusal(thrown, url)
    return fail(status, { ...refusal, stock })
  }
  const query = queryOf(url)
  query.set('done', 'stock')
  redirect(303, `${url.pathname}?${query}`)
}
