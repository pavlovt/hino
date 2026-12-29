'use client'

import Link from 'next/link'
import { notFound, redirect, useSearchParams } from 'next/navigation'
import { type FormEvent, useEffect } from 'react'
import { ToriokiError } from 'torioki'
import { followChanges } from 'torioki/browser'
import { useQuery } from 'torioki/react'
import { changesOf, STATUSES, type Task } from 'tracker-api/client'
import { ChangeForm } from '@/components/change-form'
import { createTask, moveTask } from '@/lib/actions'
import { api, projectCall, tasksCall } from '@/lib/torioki'

export function Board({ id }: { id: string }) {
  // The filter is in the URL, so the page can be sent to somebody.
  const params = useSearchParams()
  const search = params.get('search') ?? ''
  const assignee = params.get('assignee') ?? ''
  const { current: project, error: noProject } = useQuery(api, projectCall(id))
  const { current: tasks = [], error: noTasks } = useQuery(api, tasksCall(id, { search, assignee }), {
    keepPrevious: true,
  })
  useEffect(() => followChanges(api, ...changesOf(id)), [id])

  // The server gave the page its title. The project may get another name while the board is open.
  const name = project?.name
  useEffect(() => {
    if (name) document.title = `${name} · Tracker`
  }, [name])

  // Asked again, and refused: the project was deleted, or this person was removed from it.
  for (const error of [noProject, noTasks]) {
    if (!(error instanceof ToriokiError)) continue
    if (error.status === 401) redirect('/sign-in')
    if (error.status === 400 || error.status === 404) notFound()
  }
  if (!project) return <p className="muted">Loading</p>

  /** Without JavaScript the form loads the page with the filter. With it, only the tasks are asked for. */
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const query = new URLSearchParams()
    for (const [field, value] of new FormData(event.currentTarget)) if (value) query.set(field, String(value))
    window.history.pushState(null, '', `/projects/${id}${query.size ? `?${query}` : ''}`)
  }

  return (
    <>
      <div className="row between">
        <h1>{project.name}</h1>
        <Link href={`/projects/${id}/settings`}>Members and settings</Link>
      </div>
      {project.description && <p className="muted">{project.description}</p>}

      {/* The key: another filter in the URL, for example by the back button, starts a new form. */}
      <form
        key={JSON.stringify([search, assignee])}
        action={`/projects/${id}`}
        onSubmit={filter}
        className="row"
        role="search"
      >
        <input name="search" type="search" placeholder="Search tasks" aria-label="Search tasks" defaultValue={search} />
        <select name="assignee" aria-label="Assigned to" defaultValue={assignee}>
          <option value="">Everybody</option>
          {project.members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </select>
        <button type="submit" className="quiet">
          Filter
        </button>
      </form>

      <div className="board">
        {STATUSES.map(({ value, label }) => {
          const column = tasks.filter((task) => task.status === value)
          return (
            <section key={value} data-status={value} aria-label={label}>
              <h2>
                {label} <span className="muted">{column.length}</span>
              </h2>
              <ul className="plain">
                {column.map((task) => (
                  <Card key={task.id} task={task} />
                ))}
              </ul>
            </section>
          )
        })}
      </div>

      <ChangeForm action={createTask.bind(null, id)} submit="Add task" className="row" resets>
        <input name="title" placeholder="What needs to be done?" aria-label="New task" required maxLength={200} />
      </ChangeForm>
    </>
  )
}

function Card({ task }: { task: Task }) {
  return (
    <li>
      <Link href={`/tasks/${task.id}`}>{task.title}</Link>
      <p className="small muted">{[task.assignee?.name, task.dueOn && `due ${task.dueOn}`].filter(Boolean).join(', ')}</p>
      <div className="row">
        {STATUSES.filter(({ value }) => value !== task.status).map(({ value, label }) => (
          <ChangeForm
            key={value}
            action={moveTask.bind(null, task.id, task.version, value)}
            submit={label}
            className=""
            button="quiet slim"
          />
        ))}
      </div>
    </li>
  )
}
