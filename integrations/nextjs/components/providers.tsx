'use client'

import type { ReactNode } from 'react'
import { ToriokiProvider } from 'torioki/react'
import { api } from '@/lib/torioki'

/**
 * On the server the provider gives each render a client of its own in place of `api`. It is in the page that has
 * queries and not in the layout, or every page would load torioki.
 */
export function Providers({ children }: { children: ReactNode }) {
  return <ToriokiProvider client={api}>{children}</ToriokiProvider>
}
