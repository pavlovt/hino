'use server'

// Every change the pages make. An action is a public endpoint, like a route: whatever it does goes
// through the API, whose guards and schemas check the caller and the values.

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { messageOf, type Status } from 'tracker-api/client'
import { serverApi } from './api'

export type FormState = { error?: string; done?: number }
type Api = Awaited<ReturnType<typeof serverApi>>

/** Runs a change and shows the page as it is now, or returns what to tell the user. */
async function change(work: (api: Api) => Promise<unknown>): Promise<FormState> {
  try {
    await work(await serverApi())
  } catch (error) {
    return { error: messageOf(error) }
  }
  refresh()
  // A new value each time, so that a form knows when to empty itself.
  return { done: Date.now() }
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '')

export async function createProject(_state: FormState, form: FormData): Promise<FormState> {
  let id: string
  try {
    const api = await serverApi()
    id = (await api.projects.create({ body: { name: text(form, 'name'), description: text(form, 'description') } })).id
  } catch (error) {
    return { error: messageOf(error) }
  }
  // Outside of `try`: redirect() works by throwing.
  redirect(`/projects/${id}`)
}

export async function updateProject(id: string, _state: FormState, form: FormData) {
  const body = { name: text(form, 'name'), description: text(form, 'description') }
  return change((api) => api.projects.update({ params: { id }, body }))
}

export async function removeProject(id: string): Promise<FormState> {
  const result = await change((api) => api.projects.remove({ params: { id } }))
  if (result.error) return result
  redirect('/projects')
}

export async function invite(id: string, _state: FormState, form: FormData) {
  return change((api) => api.projects.invite({ params: { id }, body: { email: text(form, 'email') } }))
}

export async function dismiss(id: string, userId: string) {
  return change((api) => api.projects.dismiss({ params: { id, userId } }))
}

export async function createTask(projectId: string, _state: FormState, form: FormData) {
  return change((api) => api.projectTasks.create({ params: { projectId }, body: { title: text(form, 'title') } }))
}

export async function moveTask(id: string, version: number, status: Status) {
  return change((api) => api.tasks.update({ params: { id }, body: { version, status } }))
}

export async function updateTask(id: string, version: number, _state: FormState, form: FormData) {
  return change((api) =>
    api.tasks.update({
      params: { id },
      body: {
        version,
        title: text(form, 'title'),
        description: text(form, 'description'),
        status: text(form, 'status') as Status,
        assigneeId: text(form, 'assigneeId') || null,
        dueOn: text(form, 'dueOn') || null,
      },
    }),
  )
}

export async function removeTask(id: string, projectId: string): Promise<FormState> {
  const result = await change((api) => api.tasks.remove({ params: { id } }))
  if (result.error) return result
  redirect(`/projects/${projectId}`)
}

export async function addComment(id: string, _state: FormState, form: FormData) {
  return change((api) => api.tasks.comment({ params: { id }, body: { text: text(form, 'text') } }))
}

export async function addAttachment(taskId: string, _state: FormState, form: FormData) {
  return change((api) => api.attachments.add({ params: { taskId }, body: { file: form.get('file') as File } }))
}

export async function removeAttachment(id: string) {
  return change((api) => api.attachments.remove({ params: { id } }))
}
