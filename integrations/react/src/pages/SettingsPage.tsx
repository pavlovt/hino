import { useFactory } from '@re-runes/react';
import { SettingsPage as Page } from 'tracker-client/settings.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { ActionForm } from '../components/ActionForm';
import { Failure, Loading } from '../components/Failure';

export function SettingsPage() {
  const page = useFactory(() => new Page(tracker));
  const project = page.project.current;
  if (page.failure) return <Failure status={page.failure} />;
  if (!project) return <Loading />;
  const isOwner = project.role === 'owner';
  return (
    <>
      <title>Members and settings · Tracker</title>
      <a href={`/projects/${project.id}`}>{project.name}</a>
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
                {member.role === 'owner' && <span className="small muted">Owner</span>}
                {member.role !== 'owner' && isOwner && (
                  <ActionForm write={page.dismiss} input={() => member.id} label="Remove" button="quiet slim" />
                )}
              </li>
            ))}
          </ul>
          {isOwner && (
            <ActionForm
              className="stack"
              write={page.invite}
              input={(form) => ({ email: String(form.get('email')) })}
              label="Add member"
              resets
            >
              <label>
                Email of somebody who has signed up <input name="email" type="email" required />
              </label>
            </ActionForm>
          )}
        </section>
        {isOwner && (
          <section className="panel stack">
            <h2>Project</h2>
            {/* By its key: when somebody else has saved, the form starts again with what they saved. */}
            <ActionForm
              key={`${project.name}\n${project.description}`}
              className="stack"
              write={page.save}
              input={(form) => ({ name: String(form.get('name')), description: String(form.get('description')) })}
              label="Save"
            >
              <label>
                Name <input name="name" defaultValue={project.name} required maxLength={100} />
              </label>
              <label>
                Description <textarea name="description" defaultValue={project.description} maxLength={1000} />
              </label>
            </ActionForm>
            <ActionForm className="stack" write={page.remove} input={() => {}} label="Delete project" button="danger">
              <p className="small muted">Deletes its tasks, comments and files. This cannot be undone.</p>
            </ActionForm>
          </section>
        )}
      </div>
    </>
  );
}
