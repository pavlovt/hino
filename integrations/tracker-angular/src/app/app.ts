import { Component } from '@angular/core';
import { Frame } from 'tracker-client/frame.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { Header } from './header';
import { BoardPage } from './board-page';
import { NoPage } from './no-page';
import { SignInPage } from './sign-in-page';

const isOurs = (url: URL) => url.origin === window.location.origin && !url.pathname.startsWith('/api/');

@Component({
  selector: 'app-root',
  imports: [BoardPage, Header, NoPage, SignInPage],
  host: { style: 'display: contents', '(click)': 'follow($event)' },
  template: `
    <app-header />
    <main>
      <!-- A new page for another path, and not for another filter. -->
      @for (path of [router.url.pathname]; track path) {
        @if (path === '/sign-in') {
          <app-sign-in />
        } @else if (router.match('/projects/') !== undefined) {
          <app-board />
        } @else {
          <app-no-page />
        }
      }
    </main>
  `,
})
export class App {
  router = tracker.router;
  frame = new Frame(tracker);

  /** Links are plain `<a>`: a click on one of the app's own changes the address and loads nothing. */
  follow(event: MouseEvent) {
    const link = (event.target as Element).closest('a');
    const other = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (!link || other || event.defaultPrevented || link.target || !isOurs(new URL(link.href))) return;
    event.preventDefault();
    this.router.go(link.href);
  }
}
