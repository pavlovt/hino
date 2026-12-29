import { Hydrate } from 'torioki/react'
import { Board } from '@/components/board'
import { Providers } from '@/components/providers'
import { answers, ask, load } from '@/lib/api'
import { projectCall, tasksCall } from '@/lib/torioki'

export async function generateMetadata({ params }: PageProps<'/projects/[id]'>) {
  const { id } = await params
  return { title: (await load(() => ask(projectCall(id)))).name }
}

const first = (value: string | string[] | undefined) => [value].flat()[0] ?? ''

/**
 * The first view of the board is drawn here, with its answers for the browser. After that the board asks
 * by itself: it is the one page that shows the same data again and again, a filter at a time.
 */
export default async function BoardPage({ params, searchParams }: PageProps<'/projects/[id]'>) {
  const { id } = await params
  const { search, assignee } = await searchParams
  const filter = { search: first(search), assignee: first(assignee) }
  await load(() => Promise.all([ask(projectCall(id)), ask(tasksCall(id, filter))]))
  return (
    <Providers>
      <Hydrate data={answers()}>
        <Board id={id} />
      </Hydrate>
    </Providers>
  )
}
