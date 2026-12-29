'use client'

import { authClient } from '@/lib/auth-client'

export function SignOut() {
  async function signOut() {
    await authClient.signOut()
    // Loaded anew, so that nothing in the memory of the page is left for the next person.
    window.location.assign('/sign-in')
  }
  return (
    <button type="button" className="quiet slim" onClick={signOut}>
      Sign out
    </button>
  )
}
