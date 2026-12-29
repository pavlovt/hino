// The pages of a project follow its changes, and share one stream for it.
import { watchProject } from 'tracker-api/client'
import api, { CHANGING } from '~/torioki'

type Followed = { id: string; pages: number; end: () => void }
let followed: Followed | undefined

/** Nobody says any more when these change, so the next page asks. */
export const forgetProject = (id: string) => api.invalidate([`/api/projects/${id}`, '/api/tasks'])

function start(id: string): Followed {
  const stop = watchProject(id, () => void api.invalidate(CHANGING))
  const own: Followed = {
    id,
    pages: 0,
    end() {
      if (followed !== own) return
      followed = undefined
      stop()
    },
  }
  return own
}

/**
 * Drops the kept answers when somebody changes the project, and what is shown is asked for again. For a
 * browser. `leave()` is for a page that goes: the stream stays a moment longer, so a link from one page of the
 * project to another misses nothing. `end()` is for a page that is about to delete what it shows.
 */
export function followProject(id: string) {
  if (followed?.id !== id) {
    if (followed) void forgetProject(followed.id)
    followed?.end()
    followed = start(id)
  }
  const own = followed
  own.pages++
  return {
    leave() {
      own.pages--
      setTimeout(() => {
        if (own.pages > 0 || followed !== own) return
        own.end()
        void forgetProject(id)
      }, 1000)
    },
    end: own.end,
  }
}
