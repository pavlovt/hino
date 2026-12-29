'use client'

import { useState } from 'react'
import { authClient } from '@/lib/auth-client'

export function SignOut() {
  const [failed, setFailed] = useState(false)

  async function signOut() {
    setFailed(false)
    // better-auth's client gives what went wrong, and throws only when there was no answer.
    const { error } = await authClient.signOut().catch((error: unknown) => ({ error }))
    if (error) return setFailed(true)
    // Loaded anew, so that nothing in the memory of the page is left for the next person.
    window.location.assign('/sign-in')
  }
  return (
    <>
      <button type="button" className="quiet slim" onClick={signOut}>
        Sign out
      </button>
      {failed && (
        <span className="error" role="alert">
          That did not work. You may still be signed in.
        </span>
      )}
    </>
  )
}
