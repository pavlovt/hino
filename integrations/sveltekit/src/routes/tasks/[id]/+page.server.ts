import { redirect } from '@sveltejs/kit'
import type { Status } from 'tracker-api/client'
import { change, read, text } from '#lib/server/api.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async (event) =>
  read(event, async (api) => {
    const task = await api.tasks.get({ params: { id: event.params.id } })
    return { task, project: await api.projects.get({ params: { id: task.projectId } }) }
  })

export const actions = {
  update: async (event) => {
    const form = await event.request.formData()
    return change(event, (api) =>
      api.tasks.update({
        params: { id: event.params.id },
        body: {
          version: Number(form.get('version')),
          title: text(form, 'title'),
          description: text(form, 'description'),
          status: text(form, 'status') as Status,
          assigneeId: text(form, 'assigneeId') || null,
          dueOn: text(form, 'dueOn') || null,
        },
      }),
    )
  },
  comment: async (event) => {
    const form = await event.request.formData()
    const body = { text: text(form, 'text') }
    return change(event, (api) => api.tasks.comment({ params: { id: event.params.id }, body }))
  },
  attach: async (event) => {
    const form = await event.request.formData()
    const body = { file: form.get('file') as File }
    return change(event, (api) => api.attachments.add({ params: { taskId: event.params.id }, body }))
  },
  detach: async (event) => {
    const form = await event.request.formData()
    return change(event, (api) => api.attachments.remove({ params: { id: text(form, 'id') } }))
  },
  remove: async (event) => {
    let projectId = ''
    const refused = await change(event, async (api) => {
      const { id } = event.params
      projectId = (await api.tasks.get({ params: { id } })).projectId
      await api.tasks.remove({ params: { id } })
    })
    if (refused) return refused
    redirect(303, `/projects/${projectId}`)
  },
} satisfies Actions
