import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { Live } from '@/components/live'
import { dismiss, invite, removeProject, updateProject } from '@/lib/actions'
import { load } from '@/lib/api'

export const metadata = { title: 'Members and settings' }

export default async function Settings({ params }: PageProps<'/projects/[id]/settings'>) {
  const { id } = await params
  const project = await load((api) => api.projects.get({ params: { id } }))
  const owner = project.role === 'owner'

  return (
    <>
      <Live projectId={id} />
      <Link href={`/projects/${id}`}>{project.name}</Link>
      <h1>Members and settings</h1>
      <div className="columns">
        <section className="panel stack">
          <h2>Members</h2>
          <ul className="plain stack">
            {project.members.map((member) => (
              <li key={member.id} className="row between">
                <span>
                  {member.name} <span className="small muted">{member.email}</span>
                </span>
                {member.role === 'owner' ? (
                  <span className="small muted">Owner</span>
                ) : (
                  owner && (
                    <ActionForm
                      action={dismiss.bind(null, id, member.id)}
                      submit="Remove"
                      className=""
                      button="quiet slim"
                    />
                  )
                )}
              </li>
            ))}
          </ul>
          {owner && (
            <ActionForm action={invite.bind(null, id)} submit="Add member" resets>
              <label>
                Email of somebody who has signed up
                <input name="email" type="email" required />
              </label>
            </ActionForm>
          )}
        </section>
        {owner && (
          <section className="panel stack">
            <h2>Project</h2>
            <ActionForm action={updateProject.bind(null, id)} submit="Save">
              <label>
                Name
                <input name="name" defaultValue={project.name} required maxLength={100} />
              </label>
              <label>
                Description
                <textarea name="description" defaultValue={project.description} maxLength={1000} />
              </label>
            </ActionForm>
            <ActionForm action={removeProject.bind(null, id)} submit="Delete project" button="danger">
              <p className="small muted">Deletes its tasks, comments and files. This cannot be undone.</p>
            </ActionForm>
          </section>
        )}
      </div>
    </>
  )
}
