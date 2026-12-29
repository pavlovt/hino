import { followChanges } from 'torioki/browser'
import { changesOf } from 'tracker-api/client'
import api from '~/torioki'

/** While a page uses it, the page follows what others do in the project. */
export function useLive(projectId: string) {
  const client = useClient(api)
  let stop: (() => void) | undefined
  onMounted(() => {
    stop = followChanges(client, ...changesOf(projectId))
  })
  onUnmounted(() => stop?.())
}
