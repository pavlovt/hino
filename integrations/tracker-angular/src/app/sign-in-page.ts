import { Component } from '@angular/core';
import { EntryPage } from 'tracker-client/entry.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { ActionForm } from './action-form';
import { useTitle } from './title.rune';

@Component({
  selector: 'app-sign-in',
  imports: [ActionForm],
  host: { style: 'display: contents' },
  template: `
    <div class="panel narrow stack">
      <h1>Sign in</h1>
      <form class="stack" [run]="signIn" label="Sign in">
        <label>Email <input name="email" type="email" autocomplete="email" required /></label>
        <label>
          Password
          <input name="password" type="password" minlength="8" autocomplete="current-password" required />
        </label>
      </form>
      <p class="small muted">No account yet? <a href="/sign-up">Sign up</a></p>
    </div>
  `,
})
export class SignInPage {
  page = new EntryPage(tracker);
  title = useTitle(() => 'Sign in');

  readonly signIn = (form: FormData) =>
    this.page.signIn({ email: String(form.get('email')), password: String(form.get('password')) });
}
