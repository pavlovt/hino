import { error, fail, redirect } from '@sveltejs/kit'
import { signInFirst } from '#lib/account/urls.ts'
import { refused } from '#lib/gql.ts'
import { cancelOrder, orderDetails, payOrder } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ depends, fetch, params, url }) => {
  // The page asks again while a payment is open.
  depends('store:order')
  const { viewer } = await orderDetails({ fetch }, { id: params.id }).catch(asPage)
  if (!viewer) signInFirst(url.pathname + url.search)
  if (!viewer.order) error(404, 'No such order')
  // The checkout sends `?payment=failed` here when the payment was refused.
  return { order: viewer.order, payment: url.searchParams.get('payment') }
}

/** The refusal of an action. A session that has ended is a reason to sign in again. */
function refusalOf(thrown: unknown, path: string) {
  const found = refused(thrown)
  if (found.status === 401) signInFirst(path)
  return found
}

export const actions: Actions = {
  pay: async ({ fetch, params, request, url }) => {
    const paymentToken = String((await request.formData()).get('paymentToken') ?? '')
    try {
      await payOrder({ fetch }, { id: params.id, paymentToken })
    } catch (thrown) {
      const { status, refusal } = refusalOf(thrown, url.pathname)
      return fail(status, { ...refusal, paymentToken })
    }
    redirect(303, url.pathname)
  },
  cancel: async ({ fetch, params, url }) => {
    try {
      await cancelOrder({ fetch }, { id: params.id })
    } catch (thrown) {
      const { status, refusal } = refusalOf(thrown, url.pathname)
      return fail(status, refusal)
    }
    redirect(303, url.pathname)
  },
}
