import { $derived, $state } from '@re-runes/core/runes';
import { STATUSES, type Status, type Task } from 'tracker-api/client';
import { api, calls, query } from './api';
import { MemberPage } from './member-page.rune';

/** The board of a project. The filter is in the address. */
export class BoardPage extends MemberPage {
  id = $derived.by(() => this.tracker.router.match('/projects/'));
  search = $derived.by(() => this.tracker.router.url.searchParams.get('search') ?? '');
  assignee = $derived.by(() => this.tracker.router.url.searchParams.get('assignee') ?? '');

  // By torioki's cache the settings and the page of a task have this answer too, and none of them asks again.
  project = $state.raw(
    query(() => {
      const { id } = this;
      return id ? this.tracker.session.mine(calls.projects.get.request({ params: { id } })) : null;
    }),
  );
  // Another filter shows the tasks of the last one until its own are there, but never those of another person: with
  // another `scope`, torioki shows nothing of before.
  tasks = $state.raw(
    query(
      () => {
        const { id: projectId, search, assignee } = this;
        if (!projectId) return null;
        const query = { search: search || undefined, assignee: assignee || undefined };
        return this.tracker.session.mine(calls.projectTasks.list.request({ params: { projectId }, query }));
      },
      { keepPrevious: true },
    ),
  );
  columns = $derived.by(() =>
    STATUSES.map((column) => ({
      ...column,
      tasks: (this.tasks.current ?? []).filter(({ status }) => status === column.value),
      moves: STATUSES.filter(({ value }) => value !== column.value),
    })),
  );

  protected override shown() {
    return [this.project, this.tasks];
  }

  protected override followed() {
    return this.id;
  }

  filter(values: { search?: string; assignee?: string }) {
    const query = new URLSearchParams(Object.entries(values).filter(([, value]) => value));
    this.tracker.router.go(`${this.tracker.router.url.pathname}${query.size ? `?${query}` : ''}`);
  }

  readonly add = async (body: { title: string }) => {
    if (this.id) await api.send(calls.projectTasks.create.request({ params: { projectId: this.id }, body }));
  };

  /** Refused with a 409 when somebody was faster. */
  readonly move = ({ id, version }: Task, status: Status) =>
    api.send(calls.tasks.update.request({ params: { id }, body: { version, status } }));
}
