// torioki, the HTTP client of the board in a browser: what it has asked for is kept, so a filter that
// was shown before is there at once. On the server each request has a client of its own: see api.ts.
import { createClient } from 'torioki'
import { trackerClient } from 'tracker-api/client'

/** What a change in a project makes old. */
export const CHANGING = ['/api/projects', '/api/tasks']

/** An answer is kept for as long as this because the page follows the project: see follow.ts. */
export const api = createClient({ cache: { staleTime: 60_000 } })

/** For `request()`, which says what a call would send. torioki sends it. */
const calls = trackerClient()

export type Filter = { search: string; assignee: string }

/** What the board asks for. The server and the browser take it from here: an answer is known by its call. */
export const projectCall = (id: string) => calls.projects.get.request({ params: { id } })
export const tasksCall = (projectId: string, { search, assignee }: Filter) =>
  calls.projectTasks.list.request({
    params: { projectId },
    query: { search: search || undefined, assignee: assignee || undefined },
  })
