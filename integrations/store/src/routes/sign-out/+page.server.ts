import { redirect } from '@sveltejs/kit'
import { signOut } from '#lib/operations/index.ts'
import { asPage } from '#lib/server/refusals.ts'
import type { Actions } from './$types'

export const actions: Actions = {
  default: async ({ fetch }) => {
    await signOut({ fetch }).catch(asPage)
    redirect(303, '/')
  },
}
