import type { User } from 'tracker-api/client'
import api, { calls } from '~/torioki'

/** Who is signed in. `undefined` until the first page has asked. */
export const useUser = () => useState<User | null | undefined>('user', () => undefined)

/** Asks the API. The answer is kept only for a moment: another tab may sign somebody else in. */
export async function loadUser() {
  const user = useUser()
  user.value = (await useClient(api).send(calls.account.me.request(), { cache: { staleTime: 1000 } })).user
}
