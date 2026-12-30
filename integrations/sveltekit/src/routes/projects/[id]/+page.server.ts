import type { Status } from 'tracker-api/client'
import { change, read, text } from '#lib/server/api.ts'
import type { Actions, PageServerLoad } from './$types'

export const load: PageServerLoad = async (event) => {
  const { id } = event.params
  const search = event.url.searchParams.get('search') ?? ''
  const assignee = event.url.searchParams.get('assignee') ?? ''
  // Both are waited for, also when one is refused: the other may carry the cookie of a renewed session, and with
  // Promise.all the page would be answered before it came.
  const [project, tasks] = await read(event, async (api) => {
    const [project, tasks] = await Promise.allSettled([
      api.projects.get({ params: { id } }),
      api.projectTasks.list({
        params: { projectId: id },
        query: { search: search || undefined, assignee: assignee || undefined },
      }),
    ])
    if (project.status === 'rejected') throw project.reason
    if (tasks.status === 'rejected') throw tasks.reason
    return [project.value, tasks.value] as const
  })
  return { project, tasks, search, assignee }
}

export const actions = {
  add: async (event) => {
    const form = await event.request.formData()
    const params = { projectId: event.params.id }
    return change(event, (api) => api.projectTasks.create({ params, body: { title: text(form, 'title') } }))
  },
  move: async (event) => {
    const form = await event.request.formData()
    return change(event, (api) =>
      api.tasks.update({
        params: { id: text(form, 'id') },
        // What a hidden field says is checked by the API, like any other value.
        body: { version: Number(form.get('version')), status: text(form, 'status') as Status },
      }),
    )
  },
} satisfies Actions
