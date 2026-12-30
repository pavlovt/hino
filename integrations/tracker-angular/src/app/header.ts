import { Component } from '@angular/core';
import { Submission } from 'tracker-client/submission.rune';
import { tracker } from 'tracker-client/tracker.rune';

@Component({
  selector: 'app-header',
  host: { style: 'display: contents' },
  template: `
    <header class="top">
      <div>
        <a href="/" class="brand">Tracker</a>
        <!-- Nothing while it is not known who is here. -->
        @if (session.user) {
          <span class="muted">{{ session.user.name }}</span>
          <button type="button" class="quiet slim" [disabled]="leaving.pending" (click)="leaving.run()">
            Sign out
          </button>
          @if (leaving.message) {
            <span class="error" role="alert">That did not work. You may still be signed in.</span>
          }
        } @else if (session.user === null) {
          <a href="/sign-in">Sign in</a>
        }
      </div>
    </header>
  `,
})
export class Header {
  session = tracker.session;
  leaving = new Submission(this.session.leave);
}
