import { error, fail, redirect } from '@sveltejs/kit'
import { refusedBy } from '#lib/gql.ts'
import { checkout, checkoutDetails } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import { whole } from '#lib/shop/forms.ts'
import type { Actions, PageServerLoad } from './$types'

// The sign-in comes back to the path in `next`.
const signIn = '/sign-in?next=%2Fcheckout'

export const load: PageServerLoad = async ({ fetch }) => {
  const { viewer, cart } = await checkoutDetails({ fetch }).catch(asPage)
  if (!viewer) redirect(303, signIn)
  return { viewer, cart }
}

export const actions: Actions = {
  default: async ({ fetch, request }) => {
    const form = await request.formData()
    const text = (name: string) => String(form.get(name) ?? '')
    const typed = {
      name: text('name'),
      street: text('street'),
      extra: text('extra'),
      postcode: text('postcode'),
      city: text('city'),
      country: text('country'),
      paymentToken: text('paymentToken'),
      note: text('note'),
      keepAddress: form.has('keepAddress'),
    }
    const expectedTotal = whole(text('expectedTotal'))
    if (expectedTotal === undefined) {
      return fail(400, { message: 'The form is not complete. Send it again.', issues: [], typed })
    }

    const { paymentToken, note, keepAddress, ...address } = typed
    const input = {
      address: { ...address, extra: address.extra || null },
      expectedTotal,
      paymentToken,
      note: note || null,
      keepAddress,
    }
    const { data, errors } = await checkout({ fetch }, { input }).catch(asPage)

    const placed = data?.checkout
    if (!placed) {
      const found = refusedBy(errors)
      if (!found) error(500, 'The order could not be placed')
      // The session may have ended since the page was opened.
      if (found.status === 401) redirect(303, signIn)
      return fail(found.status, { ...found.refusal, typed })
    }
    // The order is placed also when `payment` failed. Its page pays it again.
    redirect(303, `/account/orders/${placed.order.id}${placed.payment ? '' : '?payment=failed'}`)
  },
}
