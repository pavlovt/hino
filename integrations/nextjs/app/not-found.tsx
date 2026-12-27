import Link from 'next/link'

export default function NotFound() {
  return (
    <>
      <h1>Not found</h1>
      <p>There is no such page, or it belongs to a project that you are not a member of.</p>
      <Link href="/projects">Your projects</Link>
    </>
  )
}
