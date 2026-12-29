'use client'

import { type ComponentProps, useEffect } from 'react'
import { useFormStatus } from 'react-dom'
import { ActionForm } from '@/components/action-form'
import { CHANGING } from 'tracker-api/client'
import { api } from '@/lib/torioki'

/**
 * The form of an action that changes a project. The action writes on the server, so the browser has to be told
 * which of its kept answers are old. The pages without kept answers have the plain ActionForm, and do not load
 * torioki.
 */
export function ChangeForm({ children, ...form }: ComponentProps<typeof ActionForm>) {
  return (
    <ActionForm {...form}>
      {children}
      <Drops />
    </ActionForm>
  )
}

/**
 * Renders nothing. Also for an action that leads to another page: then the form goes while it is pending.
 *
 * Not `actionDrops` of torioki, which tells the browser in a cookie: Next.js then forgets what it has loaded ahead,
 * and loads every link of the page again, twice for each write.
 */
function Drops() {
  const { pending } = useFormStatus()
  useEffect(() => {
    if (pending) return () => void api.invalidate(CHANGING)
  }, [pending])
  return null
}
