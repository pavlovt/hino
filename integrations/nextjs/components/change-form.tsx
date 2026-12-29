'use client'

import type { ComponentProps } from 'react'
import { useFormStatus } from 'react-dom'
import { useActionDrops } from 'torioki/next/client'
import { ActionForm } from '@/components/action-form'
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

/** Renders nothing. Also for an action that leads to another page: then the form goes while it is pending. */
function Drops() {
  const { pending } = useFormStatus()
  useActionDrops(api, pending)
  return null
}
