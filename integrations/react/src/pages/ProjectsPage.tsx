import { useFactory } from '@re-runes/react';
import { ProjectsPage as Page } from 'tracker-client/projects.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { ActionForm } from '../components/ActionForm';
import { Failure, Loading } from '../components/Failure';

export function ProjectsPage() {
  const page = useFactory(() => new Page(tracker));
  const projects = page.projects.current;
  if (page.failure) return <Failure status={page.failure} />;
  if (!projects) return <Loading />;
  return (
    <>
      <title>Projects · Tracker</title>
      <h1>Projects</h1>
      {projects.length === 0 && <p className="muted">You have no projects yet. Start one below.</p>}
      <ul className="cards plain">
        {projects.map((project) => (
          <li key={project.id} className="panel">
            <h2>
              <a href={`/projects/${project.id}`}>{project.name}</a>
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
        <ActionForm
          className="stack"
          write={page.create}
          input={(form) => ({ name: String(form.get('name')), description: String(form.get('description')) })}
          label="Create project"
        >
          <label>
            Name <input name="name" required maxLength={100} />
          </label>
          <label>
            Description <textarea name="description" maxLength={1000} />
          </label>
        </ActionForm>
      </section>
    </>
  );
}
