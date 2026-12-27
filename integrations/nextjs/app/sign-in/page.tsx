import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AccountForm } from '@/components/account-form'
import { currentUser } from '@/lib/api'

export const metadata = { title: 'Sign in' }

export default async function SignIn() {
  if (await currentUser()) redirect('/projects')
  return (
    <div className="panel narrow stack">
      <h1>Sign in</h1>
      <AccountForm kind="sign-in" />
      <p className="small muted">
        No account yet? <Link href="/sign-up">Sign up</Link>
      </p>
    </div>
  )
}
