'use client'

import { type ReactNode, useActionState, useEffect, useRef } from 'react'
import type { FormState } from '@/lib/actions'
import { api, CHANGING } from '@/lib/torioki'

/** A form for a server action: it shows the action's message, and works before JavaScript has loaded. */
export function ActionForm({
  action,
  submit,
  className = 'stack',
  button,
  resets = false,
  children,
}: {
  action: (state: FormState, form: FormData) => Promise<FormState>
  submit: string
  className?: string
  button?: string
  /** Empty the fields after a success. For a form that adds something. */
  resets?: boolean
  children?: ReactNode
}) {
  const [state, run, pending] = useActionState(action, {})
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (resets && state.done) form.current?.reset()
  }, [resets, state])
  // The action wrote on the server, so the browser has to be told that its kept answers are old. When the
  // action has ended, or has led to another page: then this form goes while it is still pending.
  useEffect(() => {
    if (pending) return () => void api.invalidate(CHANGING)
  }, [pending])

  return (
    <form
      ref={form}
      className={className}
      action={run}
      // React empties a form after its action, also when the action refused the values. This keeps them.
      onReset={(event) => {
        if (!state.done || !resets) event.preventDefault()
      }}
    >
      {children}
      {state.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      <button type="submit" className={button} disabled={pending}>
        {submit}
      </button>
    </form>
  )
}
