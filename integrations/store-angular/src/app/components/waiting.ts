import { Component, input } from '@angular/core';
import { $derived } from '@re-runes/angular';
import type { Resource } from '@re-runes/angular/reactivity';
import { refused } from 'store-client/client';

/** In place of a page whose answer is not there: why, or that it is on its way. */
@Component({
  selector: 'app-waiting',
  host: { style: 'display: contents' },
  template: `
    @if (!on().error) {
      <p class="quiet">Loading…</p>
    } @else {
      <h1>{{ refusal?.status ?? 500 }}</h1>
      <p>{{ refusal?.message ?? 'The store did not answer.' }}</p>
      <p><button (click)="again()">Try again</button> <a href="/">Go to the home page</a></p>
    }
  `,
})
export class Waiting {
  on = input.required<Pick<Resource<unknown>, 'current' | 'loading' | 'error' | 'refetch'>>();
  refusal = $derived.by(() => refused(this.on().error));

  again() {
    void this.on().refetch();
  }
}

@Component({
  selector: 'app-not-found',
  host: { style: 'display: contents' },
  template: `
    <h1>404</h1>
    <p>{{ message() }}</p>
    <p><a href="/">Go to the home page</a></p>
  `,
})
export class NotFound {
  message = input.required<string>();
}
