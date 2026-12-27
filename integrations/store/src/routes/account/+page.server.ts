import { chosenStates } from '#lib/account/states.ts'
import { moreAfter, signInFirst } from '#lib/account/urls.ts'
import { checkoutDetails, orders } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, url }) => {
  // The query of the checkout is the one that asks for the email and the kept address.
  const { viewer } = await checkoutDetails({ fetch }).catch(asPage)
  if (!viewer) signInFirst(url.pathname + url.search)

  const status = chosenStates(url)
  const answer = await orders(
    { fetch },
    { status: status.length > 0 ? status : undefined, after: url.searchParams.get('after') ?? undefined },
  ).catch(asPage)
  const list = answer.viewer?.orders
  return { customer: viewer, status, orders: list, more: moreAfter(url, list?.next) }
}
