import { useFactory } from '@re-runes/react';
import type { FormEvent } from 'react';
import type { Project, Status, Task } from 'tracker-api/client';
import { BoardPage as Page } from 'tracker-client/board.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { ActionForm } from '../components/ActionForm';
import { Failure, Loading } from '../components/Failure';

export function BoardPage() {
  const page = useFactory(() => new Page(tracker));
  const project = page.project.current;
  if (page.failure) return <Failure status={page.failure} />;
  if (!project) return <Loading />;
  // WORKAROUND re-runes: `columns` is read here and not in the JSX. React Compiler keeps what the JSX computes for as
  // long as `page` is the same object, and it stays the same when only a value of `createSubscriber` changes: an answer
  // of torioki's `query`. See README.md of tracker-client.
  const { search, assignee, columns } = page;
  return (
    <>
      <title>{`${project.name} · Tracker`}</title>
      <div className="row between">
        <h1>{project.name}</h1>
        <a href={`/projects/${project.id}/settings`}>Members and settings</a>
      </div>
      {project.description && <p className="muted">{project.description}</p>}

      {/* By its key: another filter in the address, for example by the back button, starts a new form. */}
      <Filter
        key={`${assignee} ${search}`}
        search={search}
        assignee={assignee}
        members={project.members}
        show={(values) => page.filter(values)}
      />

      <div className="board">
        {columns.map((column) => (
          <section key={column.value} data-status={column.value} aria-label={column.label}>
            <h2>
              {column.label} <span className="muted">{column.tasks.length}</span>
            </h2>
            <ul className="plain">
              {column.tasks.map((task) => (
                <li key={task.id}>
                  <a href={`/tasks/${task.id}`}>{task.title}</a>
                  <p className="small muted">{dueOf(task)}</p>
                  <div className="row">
                    {column.moves.map(({ value, label }) => (
                      <ActionForm
                        key={value}
                        write={(to: { task: Task; status: Status }) => page.move(to.task, to.status)}
                        input={() => ({ task, status: value })}
                        label={label}
                        button="quiet slim"
                      />
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <ActionForm
        className="row"
        write={page.add}
        input={(form) => ({ title: String(form.get('title')) })}
        label="Add task"
        resets
      >
        <input name="title" placeholder="What needs to be done?" aria-label="New task" required maxLength={200} />
      </ActionForm>
    </>
  );
}

const dueOf = (task: Task) => [task.assignee?.name, task.dueOn && `due ${task.dueOn}`].filter(Boolean).join(', ');

type FilterProps = {
  search: string;
  assignee: string;
  members: Project['members'];
  show: (values: { search: string; assignee: string }) => void;
};

function Filter({ search, assignee, members, show }: FilterProps) {
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    show({ search: String(form.get('search')), assignee: String(form.get('assignee')) });
  }
  return (
    <form className="row" role="search" onSubmit={send}>
      <input name="search" type="search" placeholder="Search tasks" aria-label="Search tasks" defaultValue={search} />
      <select name="assignee" aria-label="Assigned to" defaultValue={assignee}>
        <option value="">Everybody</option>
        {members.map((member) => (
          <option key={member.id} value={member.id}>
            {member.name}
          </option>
        ))}
      </select>
      <button type="submit" className="quiet">
        Filter
      </button>
    </form>
  );
}
