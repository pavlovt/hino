import { redirect } from '@sveltejs/kit'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ parent }) => {
  redirect(303, (await parent()).user ? '/projects' : '/sign-in')
}
