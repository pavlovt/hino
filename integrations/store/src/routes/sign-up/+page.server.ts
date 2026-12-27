import { fail, redirect } from '@sveltejs/kit'
import { safeNext } from '#lib/account/urls.ts'
import { refused } from '#lib/gql.ts'
import { signUp } from '#lib/operations/index.ts'
import type { Actions } from './$types'

export const actions: Actions = {
  default: async ({ fetch, request, url }) => {
    const form = await request.formData()
    const name = String(form.get('name') ?? '')
    const email = String(form.get('email') ?? '')
    try {
      await signUp({ fetch }, { input: { name, email, password: String(form.get('password') ?? '') } })
    } catch (thrown) {
      const { status, refusal } = refused(thrown)
      return fail(status, { ...refusal, name, email })
    }
    redirect(303, safeNext(url.searchParams.get('next')))
  },
}
