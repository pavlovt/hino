'use client'

import { useRouter } from 'next/navigation'
import { authClient } from '@/lib/auth-client'

export function SignOut() {
  const router = useRouter()
  async function signOut() {
    await authClient.signOut()
    router.push('/sign-in')
    router.refresh()
  }
  return (
    <button type="button" className="quiet slim" onClick={signOut}>
      Sign out
    </button>
  )
}
