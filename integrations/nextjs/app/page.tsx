import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/api'

export default async function Home() {
  redirect((await currentUser()) ? '/projects' : '/sign-in')
}
