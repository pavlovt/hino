'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { followProject } from '@/lib/follow'

/** Renders nothing. While it is on a page that the server draws, the page follows what others do in the project. */
export function Live({ projectId }: { projectId: string }) {
  const router = useRouter()
  useEffect(() => followProject(projectId, () => router.refresh()), [projectId, router])
  return null
}
