'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { watchProject } from 'tracker-api/client'

/** Renders nothing. While it is on a page, the page follows what others do in the project. */
export function Live({ projectId }: { projectId: string }) {
  const router = useRouter()
  useEffect(() => watchProject(projectId, () => router.refresh()), [projectId, router])
  return null
}
