import { $effect, $state, untrack } from '@re-runes/core/runes';
import { api } from './api';
import type { Tracker } from './tracker.rune';

/** What goes on for as long as the app is open. Made by the component around all pages, which has the header. */
export class Frame {
  tracker: Tracker;

  constructor(tracker: Tracker) {
    this.tracker = $state.raw(tracker);
    const { router, session } = tracker;

    $effect(() => {
      const sync = () => router.sync();
      window.addEventListener('popstate', sync);
      return () => window.removeEventListener('popstate', sync);
    });

    // Another page, and not another filter of this one.
    let path = router.url.pathname;
    $effect(() => {
      const { pathname } = router.url;
      if (pathname === path) return;
      path = pathname;
      untrack(() => void session.check());
    });

    // The key of an answer has its person in it, so the next one is not shown it. This is for the rest: nothing of who
    // has gone stays in memory, nor what was loaded in the moment when the cookie was another one's already. It also has
    // the stream of a project opened again, as who is here now.
    let last: string | null | undefined;
    $effect(() => {
      const { id } = session;
      if (last && last !== id) void api.invalidate();
      last = id;
    });
  }
}
