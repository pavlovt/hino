import type { User } from 'tracker-api/client'

/** Who is signed in. `undefined` until the first page has asked. */
export const useUser = () => useState<User | null | undefined>('user', () => undefined)

/** Asks the API again: after signing in and out. */
export async function loadUser() {
  const { $api } = useNuxtApp()
  const user = useUser()
  user.value = (await $api.account.me()).user
}
