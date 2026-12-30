import { $derived, $state } from '@re-runes/core/runes';
import type { Status } from 'tracker-api/client';
import { api, calls, query } from './api';
import { MemberPage } from './member-page.rune';
import { visitor } from './visitor';

export type TaskValues = {
  title: string;
  description: string;
  status: Status;
  assigneeId: string | null;
  dueOn: string | null;
};

export class TaskPage extends MemberPage {
  id = $derived.by(() => this.tracker.router.match('/tasks/'));
  task = $state.raw(
    query(() => {
      const { id } = this;
      return id ? this.tracker.session.mine(calls.tasks.get.request({ params: { id } })) : null;
    }),
  );
  projectId = $derived.by(() => this.task.current?.projectId);
  project = $state.raw(
    query(() => {
      const id = this.projectId;
      return id ? this.tracker.session.mine(calls.projects.get.request({ params: { id } })) : null;
    }),
  );

  protected override shown() {
    return [this.task, this.project];
  }

  protected override followed() {
    return this.projectId;
  }

  /** `version` is that of the task that the form was filled with. Refused with a 409 when somebody was faster. */
  readonly save = async (version: number, values: TaskValues) => {
    if (this.id) await api.send(calls.tasks.update.request({ params: { id: this.id }, body: { version, ...values } }));
  };

  readonly comment = async (body: { text: string }) => {
    if (this.id) await api.send(calls.tasks.comment.request({ params: { id: this.id }, body }));
  };

  readonly attach = async (body: { file: File }) => {
    if (this.id) await api.send(calls.attachments.add.request({ params: { taskId: this.id }, body }));
  };

  readonly detach = (id: string) => api.send(calls.attachments.remove.request({ params: { id } }));

  readonly remove = async () => {
    const { id, projectId } = this;
    if (!id) return;
    const write = visitor.begin();
    // This page still shows both, and would ask for the task in vain.
    const shown = [this.task, this.project];
    for (const query of shown) query.stop();
    try {
      await api.send(calls.tasks.remove.request({ params: { id } }));
    } catch (error) {
      for (const query of shown) void query.refetch();
      throw error;
    }
    if (!write.cleared) this.tracker.router.go(`/projects/${projectId}`);
  };
}
