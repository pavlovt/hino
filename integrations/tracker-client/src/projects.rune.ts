import { $state } from '@re-runes/core/runes';
import { api, calls, query } from './api';
import { MemberPage } from './member-page.rune';
import { visitor } from './visitor';

export class ProjectsPage extends MemberPage {
  // Not kept for long: this page follows no project, so nobody tells it of a change.
  projects = $state.raw(
    query(
      () => (this.tracker.router.url.pathname === '/projects' ? this.tracker.session.mine(calls.projects.list.request()) : null),
      { staleTime: 5000 },
    ),
  );

  protected override shown() {
    return [this.projects];
  }

  readonly create = async (body: { name: string; description?: string }) => {
    const write = visitor.begin();
    // The list is dropped when the page is left, or it would be loaded for a page that goes.
    const { id } = await api.send(calls.projects.create.request({ body }), { invalidates: false });
    // Somebody else is here by now.
    if (write.cleared) return;
    this.tracker.router.go(`/projects/${id}`);
    await api.invalidate({ exact: '/api/projects' });
  };
}
