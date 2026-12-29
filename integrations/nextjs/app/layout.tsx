import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import 'tracker-ui/tracker.css'
import { Providers } from '@/components/providers'
import { SignOut } from '@/components/sign-out'
import { currentUser } from '@/lib/api'

export const metadata: Metadata = { title: { default: 'Tracker', template: '%s · Tracker' } }

export default async function RootLayout({ children }: { children: ReactNode }) {
  const user = await currentUser()
  return (
    <html lang="en">
      <body>
        <header className="top">
          <div>
            <Link href="/" className="brand">
              Tracker
            </Link>
            {user ? (
              <>
                <span className="muted">{user.name}</span>
                <SignOut />
              </>
            ) : (
              <Link href="/sign-in">Sign in</Link>
            )}
          </div>
        </header>
        <main>
          <Providers>{children}</Providers>
        </main>
      </body>
    </html>
  )
}
