import { redirect } from '@sveltejs/kit'
import { change, read, text } from '#lib/server/api.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async (event) => ({
  projects: await read(event, (api) => api.projects.list()),
})

export const actions = {
  default: async (event) => {
    const form = await event.request.formData()
    let id = ''
    const refused = await change(event, async (api) => {
      const body = { name: text(form, 'name'), description: text(form, 'description') }
      id = (await api.projects.create({ body })).id
    })
    if (refused) return refused
    redirect(303, `/projects/${id}`)
  },
} satisfies Actions
