import Link from 'next/link'
import { STATUSES } from 'tracker-api/client'
import { ChangeForm } from '@/components/change-form'
import { Live } from '@/components/live'
import { addAttachment, addComment, removeAttachment, removeTask, updateTask } from '@/lib/actions'
import { load } from '@/lib/api'

export const metadata = { title: 'Task' }

export default async function TaskPage({ params }: PageProps<'/tasks/[id]'>) {
  const { id } = await params
  const { task, project } = await load(async (api) => {
    const task = await api.tasks.get({ params: { id } })
    return { task, project: await api.projects.get({ params: { id: task.projectId } }) }
  })

  return (
    <>
      <Live projectId={project.id} />
      <Link href={`/projects/${project.id}`}>{project.name}</Link>
      <h1>{task.title}</h1>
      <div className="columns">
        <div className="stack">
          <section className="panel">
            {/* The key: after a change by somebody else, the form starts again from the new values. */}
            <ChangeForm key={task.version} action={updateTask.bind(null, id, task.version)} submit="Save">
              <label>
                Title
                <input name="title" defaultValue={task.title} required maxLength={200} />
              </label>
              <label>
                Description
                <textarea name="description" defaultValue={task.description} maxLength={10_000} />
              </label>
              <label>
                Status
                <select name="status" defaultValue={task.status}>
                  {STATUSES.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Assigned to
                <select name="assigneeId" defaultValue={task.assignee?.id ?? ''}>
                  <option value="">Nobody</option>
                  {project.members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Due
                <input name="dueOn" type="date" defaultValue={task.dueOn ?? ''} />
              </label>
            </ChangeForm>
          </section>

          <section className="panel">
            <h2>Comments</h2>
            {task.comments.map((comment) => (
              <article key={comment.id} className="comment">
                <div className="small muted">
                  {comment.author?.name ?? 'Somebody who left'},{' '}
                  <time dateTime={comment.createdAt}>{comment.createdAt.slice(0, 16).replace('T', ' ')} UTC</time>
                </div>
                {comment.text}
              </article>
            ))}
            <ChangeForm action={addComment.bind(null, id)} submit="Comment" resets>
              <textarea name="text" aria-label="Your comment" required maxLength={5000} />
            </ChangeForm>
          </section>
        </div>

        <div className="stack">
          <section className="panel stack">
            <h2>Files</h2>
            <ul className="plain stack">
              {task.attachments.map((file) => (
                <li key={file.id} className="row between">
                  {/* Not a <Link>: it is a file of the API and not a page. */}
                  <a href={`/api/attachments/${file.id}`}>{file.name}</a>
                  <ChangeForm
                    action={removeAttachment.bind(null, file.id)}
                    submit="Remove"
                    className=""
                    button="quiet slim"
                  />
                </li>
              ))}
            </ul>
            <ChangeForm action={addAttachment.bind(null, id)} submit="Attach" resets>
              <input name="file" type="file" aria-label="File, at most 5 MB" required />
            </ChangeForm>
          </section>
          <ChangeForm action={removeTask.bind(null, id, project.id)} submit="Delete task" button="danger" />
        </div>
      </div>
    </>
  )
}
