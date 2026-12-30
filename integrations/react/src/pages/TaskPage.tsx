import { useFactory } from '@re-runes/react';
import { type Project, STATUSES, type Status, type TaskDetail } from 'tracker-api/client';
import { TaskPage as Page, type TaskValues } from 'tracker-client/task.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { ActionForm } from '../components/ActionForm';
import { Failure, Loading } from '../components/Failure';

export function TaskPage() {
  const page = useFactory(() => new Page(tracker));
  const task = page.task.current;
  const project = page.project.current;
  if (page.failure) return <Failure status={page.failure} />;
  if (!task || !project) return <Loading />;
  return (
    <>
      <title>{`${task.title} · Tracker`}</title>
      <a href={`/projects/${project.id}`}>{project.name}</a>
      <h1>{task.title}</h1>
      <div className="columns">
        <div className="stack">
          <section className="panel">
            {/*
              The page loads the task again whenever somebody changes the project. What is typed and not saved stays,
              since the fields have only their first value from here. Another version of the task starts a new form.
            */}
            <TaskForm key={task.version} task={task} members={project.members} save={page.save} />
          </section>
          <section className="panel">
            <h2>Comments</h2>
            {task.comments.map((comment) => (
              <article key={comment.id} className="comment">
                <div className="small muted">
                  {comment.author?.name ?? 'Somebody who left'},{' '}
                  <time dateTime={comment.createdAt}>{timeOf(comment.createdAt)}</time>
                </div>
                {comment.text}
              </article>
            ))}
            <ActionForm
              className="stack"
              write={page.comment}
              input={(form) => ({ text: String(form.get('text')) })}
              label="Comment"
              resets
            >
              <textarea name="text" aria-label="Your comment" required maxLength={5000} />
            </ActionForm>
          </section>
        </div>

        <div className="stack">
          <section className="panel stack">
            <h2>Files</h2>
            <ul className="plain stack">
              {task.attachments.map((file) => (
                <li key={file.id} className="row between">
                  <a href={`/api/attachments/${file.id}`}>{file.name}</a>
                  <ActionForm write={page.detach} input={() => file.id} label="Remove" button="quiet slim" />
                </li>
              ))}
            </ul>
            <ActionForm
              className="stack"
              write={page.attach}
              input={(form) => ({ file: form.get('file') as File })}
              label="Attach"
              resets
            >
              <input name="file" type="file" aria-label="File, at most 5 MB" required />
            </ActionForm>
          </section>
          <ActionForm write={page.remove} input={() => {}} label="Delete task" button="danger" />
        </div>
      </div>
    </>
  );
}

const timeOf = (at: string) => `${at.slice(0, 16).replace('T', ' ')} UTC`;

type TaskFormProps = {
  task: TaskDetail;
  members: Project['members'];
  save: (version: number, values: TaskValues) => Promise<void>;
};

function TaskForm({ task, members, save }: TaskFormProps) {
  function valuesOf(form: FormData): TaskValues {
    const value = (name: string) => String(form.get(name));
    return {
      title: value('title'),
      description: value('description'),
      status: value('status') as Status,
      assigneeId: value('assigneeId') || null,
      dueOn: value('dueOn') || null,
    };
  }
  return (
    <ActionForm
      className="stack"
      write={(values: TaskValues) => save(task.version, values)}
      input={valuesOf}
      label="Save"
    >
      <label>
        Title <input name="title" defaultValue={task.title} required maxLength={200} />
      </label>
      <label>
        Description <textarea name="description" defaultValue={task.description} maxLength={10000} />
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
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Due <input name="dueOn" type="date" defaultValue={task.dueOn ?? ''} />
      </label>
    </ActionForm>
  );
}
