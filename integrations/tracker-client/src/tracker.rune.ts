import { $state } from '@re-runes/core/runes';
import { Router } from './router.rune';
import { Session } from './session.rune';

/** What there is once for the app. What a page shows is made by its component: see README.md. */
export class Tracker {
  router: Router;
  session: Session;

  constructor() {
    this.router = $state.raw(new Router());
    this.session = $state.raw(new Session());
  }
}

export const tracker = new Tracker();
