import { $derived, $state } from '@re-runes/core/runes';
import { api, calls, query } from './api';
import { MemberPage } from './member-page.rune';
import { visitor } from './visitor';

/** The members of a project, and what its owner can change. */
export class SettingsPage extends MemberPage {
  id = $derived.by(() => this.tracker.router.match('/projects/', '/settings'));
  project = $state.raw(
    query(() => {
      const { id } = this;
      return id ? this.tracker.session.mine(calls.projects.get.request({ params: { id } })) : null;
    }),
  );

  protected override shown() {
    return [this.project];
  }

  protected override followed() {
    return this.id;
  }

  readonly invite = async (body: { email: string }) => {
    if (this.id) await api.send(calls.projects.invite.request({ params: { id: this.id }, body }));
  };

  readonly dismiss = async (userId: string) => {
    if (this.id) await api.send(calls.projects.dismiss.request({ params: { id: this.id, userId } }));
  };

  readonly save = async (body: { name: string; description: string }) => {
    if (this.id) await api.send(calls.projects.update.request({ params: { id: this.id }, body }));
  };

  readonly remove = async () => {
    const { id } = this;
    if (!id) return;
    const write = visitor.begin();
    // This page still shows the project, and would ask for it in vain.
    this.project.stop();
    try {
      await api.send(calls.projects.remove.request({ params: { id } }));
    } catch (error) {
      void this.project.refetch();
      throw error;
    }
    if (!write.cleared) this.tracker.router.go('/projects');
  };
}
