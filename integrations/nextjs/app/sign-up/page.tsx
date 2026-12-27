import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AccountForm } from '@/components/account-form'
import { currentUser } from '@/lib/api'

export const metadata = { title: 'Sign up' }

export default async function SignUp() {
  if (await currentUser()) redirect('/projects')
  return (
    <div className="panel narrow stack">
      <h1>Sign up</h1>
      <AccountForm kind="sign-up" />
      <p className="small muted">
        You have an account? <Link href="/sign-in">Sign in</Link>
      </p>
    </div>
  )
}
