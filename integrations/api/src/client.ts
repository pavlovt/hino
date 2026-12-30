// The typed client. It is the only file that reaches a browser, and it takes types from the server
// and nothing else.
import { type ClientOptions, ClientError, createClient, type Refusal, refusalOf } from 'hinojs/client'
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

export { ClientError, type Refusal, refusalOf }

/** A sentence for the user about what went wrong. Anything that is not an answer of the API is thrown on. */
export function messageOf(error: unknown): string {
  const refusal = refusalOf(error)
  // A 5xx is no refusal, and what it says is not for the user.
  if (!refusal && !(error instanceof ClientError)) throw error
  return refusal?.issues.map(({ message }) => message).join('. ') || refusal?.message || 'Something went wrong'
}

/** What a change in a project makes old, for the pages that keep answers with torioki. */
export const CHANGING = ['/api/projects', '/api/tasks']

/**
 * How such a page follows a project: `followChanges(client, ...changesOf(id))` of `torioki/browser`. The pages of
 * a project share one stream, which stays a moment after the last of them, so that a link to the next misses
 * nothing. When it ends, nobody says any more what changes, and the kept answers go. So an answer can be kept
 * for long.
 */
export const changesOf = (projectId: string) => {
  const project = `/api/projects/${encodeURIComponent(projectId)}`
  return [
    `${project}/changes`,
    {
      drops: [project, '/api/tasks'] as string[],
      // A write of this page has dropped its own already: see `write` in live.ts.
      writeId: ({ data }: { data: string }) => (JSON.parse(data) as { write?: string }).write,
      linger: 1000,
      dropAtEnd: true,
    },
  ] as const
}

/**
 * Calls `changed` when somebody changes the project, for a page without torioki. For a browser. Returns the
 * function that stops it.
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
