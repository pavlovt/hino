'use client'

import type { ReactNode } from 'react'
import { GetbyProvider } from 'getby.js/react'
import { api } from '@/lib/getby'

/**
 * On the server the provider gives each render a client of its own in place of `api`. It is in the page that has
 * queries and not in the layout, or every page would load getby.
 */
export function Providers({ children }: { children: ReactNode }) {
  return <GetbyProvider client={api}>{children}</GetbyProvider>
}
