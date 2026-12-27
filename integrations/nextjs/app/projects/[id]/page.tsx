import Form from 'next/form'
import Link from 'next/link'
import { STATUSES, type Task } from 'tracker-api/client'
import { ActionForm } from '@/components/action-form'
import { Live } from '@/components/live'
import { createTask, moveTask } from '@/lib/actions'
import { load } from '@/lib/api'

export async function generateMetadata({ params }: PageProps<'/projects/[id]'>) {
  const { id } = await params
  return { title: (await load((api) => api.projects.get({ params: { id } }))).name }
}

export default async function Board({ params, searchParams }: PageProps<'/projects/[id]'>) {
  const { id } = await params
  const query = await searchParams
  const search = typeof query.search === 'string' ? query.search : ''
  const assignee = typeof query.assignee === 'string' ? query.assignee : ''

  const [project, tasks] = await load((api) =>
    Promise.all([
      api.projects.get({ params: { id } }),
      api.projectTasks.list({
        params: { projectId: id },
        query: { search: search || undefined, assignee: assignee || undefined },
      }),
    ]),
  )

  return (
    <>
      <Live projectId={id} />
      <div className="row between">
        <h1>{project.name}</h1>
        <Link href={`/projects/${id}/settings`}>Members and settings</Link>
      </div>
      {project.description && <p className="muted">{project.description}</p>}

      <Form action={`/projects/${id}`} className="row" role="search">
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
      </Form>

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

      <ActionForm action={createTask.bind(null, id)} submit="Add task" className="row" resets>
        <input name="title" placeholder="What needs to be done?" aria-label="New task" required maxLength={200} />
      </ActionForm>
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
          <ActionForm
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
