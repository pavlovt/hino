// The pages of a project follow its changes, and share one stream for it.
import { watchProject } from 'tracker-api/client'
import { api, CHANGING } from './torioki'

type Followed = { id: string; pages: Set<() => void>; end: () => void }
let followed: Followed | undefined

function start(id: string): Followed {
  const pages = new Set<() => void>()
  const stop = watchProject(id, () => {
    void api.invalidate(CHANGING)
    for (const changed of pages) changed()
  })
  const own: Followed = {
    id,
    pages,
    end() {
      if (followed !== own) return
      followed = undefined
      stop()
      // Nobody says any more when these change, so the next page asks.
      void api.invalidate([`/api/projects/${id}`, '/api/tasks'])
    },
  }
  return own
}

/**
 * Drops the kept answers when somebody changes the project, and calls `changed`. For a browser. Returns
 * the function that stops it. The stream stays a moment longer, so a link from one page of the project to
 * another misses nothing.
 */
export function followProject(id: string, changed: () => void = () => {}): () => void {
  if (followed?.id !== id) {
    followed?.end()
    followed = start(id)
  }
  const { pages, end } = followed
  // A function of its own, for two pages that give the same one.
  const page = () => changed()
  pages.add(page)
  return () => {
    pages.delete(page)
    setTimeout(() => pages.size === 0 && end(), 1000)
  }
}
