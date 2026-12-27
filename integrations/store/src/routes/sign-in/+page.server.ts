// A first proof that the cookie of the session arrives. The real page replaces it.
import { QueryError, query } from '#lib/api.ts'
import { fail, redirect } from '@sveltejs/kit'
import signIn from '../../../../store-api/operations/SignIn.graphql?raw'
import type { Actions } from './$types'

export const actions: Actions = {
  default: async ({ fetch, request }) => {
    const form = await request.formData()
    const email = String(form.get('email') ?? '')
    try {
      await query(fetch, signIn, { email, password: String(form.get('password') ?? '') })
    } catch (error) {
      if (!(error instanceof QueryError)) throw error
      return fail(400, { email, message: error.message })
    }
    redirect(303, '/')
  },
}
