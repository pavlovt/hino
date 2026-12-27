import { error, fail, redirect } from '@sveltejs/kit'
import { adminRefusal, asAdminPage } from '#lib/admin/refusals.ts'
import { adminOrder, shipOrder } from '#lib/operations/index.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ fetch, params, url }) => {
  const { admin } = await adminOrder({ fetch }, { id: params.id }).catch(asAdminPage(url))
  if (!admin?.order) error(404, 'No such order')
  return { order: admin.order, done: url.searchParams.get('done') }
}

export const actions: Actions = {
  ship: async ({ fetch, params, url }) => {
    try {
      await shipOrder({ fetch }, { id: params.id })
    } catch (thrown) {
      const { status, refusal } = adminRefusal(thrown, url)
      return fail(status, refusal)
    }
    redirect(303, `${url.pathname}?done=shipped`)
  },
}
