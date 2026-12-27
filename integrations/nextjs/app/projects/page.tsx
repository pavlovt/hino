import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { createProject } from '@/lib/actions'
import { load } from '@/lib/api'

export const metadata = { title: 'Projects' }

export default async function Projects() {
  const projects = await load((api) => api.projects.list())
  return (
    <>
      <h1>Projects</h1>
      {projects.length === 0 && <p className="muted">You have no projects yet. Start one below.</p>}
      <ul className="cards plain">
        {projects.map((project) => (
          <li key={project.id} className="panel">
            <h2>
              <Link href={`/projects/${project.id}`}>{project.name}</Link>
            </h2>
            {project.description && <p>{project.description}</p>}
            <p className="small muted">
              {project.open} open, {project.done} done
            </p>
          </li>
        ))}
      </ul>
      <section className="panel narrow">
        <h2>New project</h2>
        <ActionForm action={createProject} submit="Create project">
          <label>
            Name
            <input name="name" required maxLength={100} />
          </label>
          <label>
            Description
            <textarea name="description" maxLength={1000} />
          </label>
        </ActionForm>
      </section>
    </>
  )
}
