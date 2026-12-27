'use client'

import { useRouter } from 'next/navigation'
import { type FormEvent, useState } from 'react'
import { authClient } from '@/lib/auth-client'

/** Signing in and signing up. better-auth sets the cookie in its answer, so the browser itself asks. */
export function AccountForm({ kind }: { kind: 'sign-in' | 'sign-up' }) {
  const router = useRouter()
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const [name, email, password] = ['name', 'email', 'password'].map((field) => String(form.get(field) ?? ''))
    setPending(true)
    const result =
      kind === 'sign-up'
        ? await authClient.signUp.email({ name, email, password })
        : await authClient.signIn.email({ email, password })
    setPending(false)
    if (result.error) return setError(result.error.message ?? 'That did not work')
    router.push('/projects')
    // The layout was rendered for somebody who is not signed in.
    router.refresh()
  }

  return (
    <form className="stack" method="post" onSubmit={submit}>
      {kind === 'sign-up' && (
        <label>
          Name
          <input name="name" autoComplete="name" required />
        </label>
      )}
      <label>
        Email
        <input name="email" type="email" autoComplete="email" required />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          minLength={8}
          autoComplete={kind === 'sign-up' ? 'new-password' : 'current-password'}
          required
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={pending}>
        {kind === 'sign-up' ? 'Sign up' : 'Sign in'}
      </button>
    </form>
  )
}
