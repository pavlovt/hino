import { redirect } from '@sveltejs/kit'
import { change, read, text } from '#lib/server/api.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async (event) => ({
  project: await read(event, (api) => api.projects.get({ params: { id: event.params.id } })),
})

export const actions = {
  update: async (event) => {
    const form = await event.request.formData()
    const body = { name: text(form, 'name'), description: text(form, 'description') }
    return change(event, (api) => api.projects.update({ params: { id: event.params.id }, body }))
  },
  invite: async (event) => {
    const form = await event.request.formData()
    const body = { email: text(form, 'email') }
    return change(event, (api) => api.projects.invite({ params: { id: event.params.id }, body }))
  },
  dismiss: async (event) => {
    const form = await event.request.formData()
    const params = { id: event.params.id, userId: text(form, 'userId') }
    return change(event, (api) => api.projects.dismiss({ params }))
  },
  remove: async (event) => {
    const refused = await change(event, (api) => api.projects.remove({ params: { id: event.params.id } }))
    if (refused) return refused
    redirect(303, '/projects')
  },
} satisfies Actions
