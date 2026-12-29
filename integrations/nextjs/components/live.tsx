'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { followChanges } from 'torioki/browser'
import { changesOf } from 'tracker-api/client'
import { api } from '@/lib/torioki'

/** Renders nothing. While it is on a page that the server draws, the page follows what others do in the project. */
export function Live({ projectId }: { projectId: string }) {
  const router = useRouter()
  useEffect(() => {
    const stop = followChanges(api, ...changesOf(projectId))
    // What is dropped is old on this page too. Several drops at once are one page: an action, and its own event.
    let soon: ReturnType<typeof setTimeout> | undefined
    const off = api.subscribe(({ type }) => {
      if (type !== 'invalidate') return
      clearTimeout(soon)
      soon = setTimeout(() => router.refresh(), 100)
    })
    return () => {
      clearTimeout(soon)
      off()
      stop()
    }
  }, [projectId, router])
  return null
}
