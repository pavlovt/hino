// The typed client. It is the only file that reaches a browser, and it takes types from the server
// and nothing else.
import { type ClientOptions, ClientError, createClient } from 'hinojs/client'
import type { Api } from './api.js'
import manifest from './manifest.json' with { type: 'json' }

export const trackerClient = (options?: ClientOptions) => createClient<Api>(manifest as never, options)
export type TrackerClient = ReturnType<typeof trackerClient>

type Result<T extends (...args: never[]) => unknown> = Awaited<ReturnType<T>>
export type User = NonNullable<Result<TrackerClient['account']['me']>['user']>
export type ProjectSummary = Result<TrackerClient['projects']['list']>[number]
export type Project = Result<TrackerClient['projects']['get']>
export type Task = Result<TrackerClient['projectTasks']['list']>[number]
export type TaskDetail = Result<TrackerClient['tasks']['get']>
export type Status = Task['status']

export const STATUSES: { value: Status; label: string }[] = [
  { value: 'todo', label: 'To do' },
  { value: 'doing', label: 'In progress' },
  { value: 'done', label: 'Done' },
]

export { ClientError }

/** A sentence for the user about what went wrong. Anything that is not an answer of the API is thrown on. */
export function messageOf(error: unknown): string {
  if (!(error instanceof ClientError)) throw error
  const problem = error.problem as { detail?: string; errors?: { message: string }[] } | undefined
  if (error.status === 409 && !problem?.detail) return 'Somebody else changed this. Load the page again.'
  return problem?.errors?.map(({ message }) => message).join('. ') || problem?.detail || 'Something went wrong'
}

/**
 * Calls `changed` when somebody changes the project. For a browser. Returns the function that stops it.
 *
 * `EventSource` connects again by itself and says which event it had last. It gives up when the server
 * refuses: after a restart the server does not know that event any more. So this opens a new one, and
 * calls `changed`, because something may have been missed.
 */
export function watchProject(projectId: string, changed: () => void): () => void {
  let source: EventSource
  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = (work: () => void, delay: number) => {
    clearTimeout(timer)
    timer = setTimeout(work, delay)
  }
  const open = () => {
    source = new EventSource(`/api/projects/${encodeURIComponent(projectId)}/changes`)
    // Several changes at once are one reload.
    source.onmessage = () => soon(changed, 100)
    source.onerror = () => {
      if (source.readyState !== EventSource.CLOSED) return
      soon(() => {
        open()
        changed()
      }, 3000)
    }
  }
  open()
  return () => {
    clearTimeout(timer)
    source.close()
  }
}
