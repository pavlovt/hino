import { $effect, $state, untrack } from '@re-runes/core/runes';
import type { Tracker } from './tracker.rune';

export type Credentials = { name?: string; email: string; password: string };

/** The pages for signing in and up. Whoever is here, or has just come, is led to the projects. */
export class EntryPage {
  tracker: Tracker;

  constructor(tracker: Tracker) {
    this.tracker = $state.raw(tracker);
    const { router, session } = tracker;
    $effect(() => {
      if (session.id) untrack(() => router.go('/projects', { replace: true }));
    });
  }

  readonly signIn = (values: Credentials) => this.tracker.session.enter('sign-in', values);
  readonly signUp = (values: Credentials) => this.tracker.session.enter('sign-up', values);
}
