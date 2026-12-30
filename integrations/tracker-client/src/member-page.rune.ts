import { $derived, $effect, $state, untrack } from '@re-runes/core/runes';
import { followChanges } from 'torioki/browser';
import { changesOf, ClientError } from 'tracker-api/client';
import { api } from './api';
import type { Tracker } from './tracker.rune';

type Loaded = { current: unknown; error: unknown };

/** The status with which the API refused a call. 400 is an id in the address that is none. */
const statusOf = (error: unknown) =>
  error instanceof ClientError ? (error.status === 400 ? 404 : error.status) : undefined;

/** What the pages have in common that are for somebody who has signed in. */
export class MemberPage {
  tracker: Tracker;
  /**
   * The status to show in place of the page. A page that is open goes only when the API refuses it: what it shows is
   * gone, or is not this person's any more. Any other failure to load it again passes, so the page stays, with what is
   * typed into it, and the next change loads it again.
   */
  failure = $derived.by((): number | undefined => {
    for (const { current, error } of [this.tracker.session.me, ...this.shown()]) {
      if (!error) continue;
      const status = statusOf(error) ?? 500;
      if ([401, 403, 404].includes(status) || current === undefined) return status;
    }
    return undefined;
  });
  /** A value of its own, so that a task that is loaded again does not connect again. */
  #followed = $derived.by(() => (this.tracker.session.id && !this.failure ? this.followed() : undefined));

  constructor(tracker: Tracker) {
    this.tracker = $state.raw(tracker);
    const { router, session } = tracker;

    // The one way to the sign-in: after a sign-out here or in another tab, an end of the session, and Back.
    $effect(() => {
      if (session.id === null) untrack(() => router.go('/sign-in', { replace: true }));
    });
    // The session has ended, or is another one's, and no tab said so.
    $effect(() => {
      if (this.failure === 401) untrack(() => void session.check({ now: true }));
    });
    // WORKAROUND re-runes: in React, what `createSubscriber` tells is not heard through a field of a class, unless an
    // effect reads it, and torioki's `query` is made with it. This effect reads all of `shown()`, by `failure`. See
    // README.md.
    $effect(() => {
      const project = this.#followed;
      if (project) return followChanges(api, ...changesOf(project));
    });
  }

  /** The queries that the page cannot do without. */
  protected shown(): Loaded[] {
    return [];
  }

  /** The project whose changes the page follows. */
  protected followed(): string | undefined {
    return undefined;
  }
}
