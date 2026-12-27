import { fail, redirect } from '@sveltejs/kit'
import { refused } from '#lib/gql.ts'
import { applyVoucher, cartDetails, changeCart } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import { whole } from '#lib/shop/forms.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = ({ fetch }) => cartDetails({ fetch }).catch(asPage)

export const actions: Actions = {
  change: async ({ fetch, request }) => {
    const form = await request.formData()
    // The button "Remove" of a line sends its id, and the other quantities are saved with it. The button is not
    // named `remove`: a field of that name hides `form.remove()`, which Svelte calls to take the form away.
    const drop = form.get('drop')
    const removed = drop === null ? undefined : String(drop)
    const typed: Record<string, string> = {}
    const changes: { lineId: string; quantity: number }[] = []
    let wrong = false
    for (const value of form.getAll('line')) {
      const lineId = String(value)
      typed[lineId] = String(form.get(`quantity:${lineId}`) ?? '')
      const quantity = lineId === removed ? 0 : whole(typed[lineId])
      if (quantity === undefined) wrong = true
      else changes.push({ lineId, quantity })
    }
    // A voucher has no quantity field.
    if (removed !== undefined && !(removed in typed)) changes.push({ lineId: removed, quantity: 0 })
    if (wrong) {
      return fail(400, { of: 'cart', message: 'A quantity is a whole number, such as 2', issues: [], typed })
    }
    try {
      await changeCart({ fetch }, { changes })
    } catch (thrown) {
      const { status, refusal } = refused(thrown)
      return fail(status, { ...refusal, of: 'cart', typed })
    }
    redirect(303, '/cart')
  },

  voucher: async ({ fetch, request }) => {
    const form = await request.formData()
    const code = String(form.get('code') ?? '')
    try {
      await applyVoucher({ fetch }, { code })
    } catch (thrown) {
      const { status, refusal } = refused(thrown)
      return fail(status, { ...refusal, of: 'voucher', code })
    }
    redirect(303, '/cart')
  },
}
