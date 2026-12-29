import { Component } from '@angular/core';
import { Field } from '../components/field';
import { Title } from '../components/title';
import { issueAt } from 'store-client/client';
import { signIn, signUp } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';

/** Where to go after a sign-in: a path of this site only, so that a link cannot send the visitor elsewhere. */
function safeNext(next: string | null) {
  const base = 'http://store.invalid';
  const url = next && URL.canParse(next, base) ? new URL(next, base) : undefined;
  if (url?.origin !== base) return '/';
  const path = url.pathname + url.search + url.hash;
  // `/.//host` becomes the path `//host`, which a browser reads as another site.
  return path.startsWith('//') ? '/' : path;
}

const typedIn = (event: Event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget as HTMLFormElement);
  return (name: string) => String(form.get(name) ?? '');
};

@Component({
  selector: 'app-sign-in-page',
  imports: [Field, Title],
  host: { style: 'display: contents' },
  template: `
    <div class="acc">
      <app-title text="Sign in | Hino Store" />
      <h1>Sign in</h1>
      @if (form.refusal; as refusal) {
        <p class="problem" role="alert">{{ refusal.message }}</p>
      }
      <form class="fields" (submit)="send($event)">
        <app-field label="Email" name="email" type="email" autocomplete="username" [required]="true" [problem]="problem('email')" />
        <app-field
          label="Password"
          name="password"
          type="password"
          autocomplete="current-password"
          [required]="true"
          [problem]="problem('password')"
        />
        <button [disabled]="form.pending">Sign in</button>
      </form>
      <p>No account yet? <a [href]="'/sign-up' + router.url.search">Create one</a></p>
    </div>
  `,
})
export class SignInPage {
  router = shop.router;
  form = new Submission();

  problem(path: string) {
    return issueAt(this.form.refusal, path);
  }

  send(event: Event) {
    const text = typedIn(event);
    const { url } = this.router;
    void this.form.run(() =>
      signIn({ email: text('email'), password: text('password') }, safeNext(url.searchParams.get('next'))),
    );
  }
}

@Component({
  selector: 'app-sign-up-page',
  imports: [Field, Title],
  host: { style: 'display: contents' },
  template: `
    <div class="acc">
      <app-title text="Create an account | Hino Store" />
      <h1>Create an account</h1>
      @if (form.refusal; as refusal) {
        <p class="problem" role="alert">{{ refusal.message }}</p>
      }
      <form class="fields" (submit)="send($event)">
        <app-field label="Name" name="name" autocomplete="name" [required]="true" [problem]="problem('input.name')" />
        <app-field label="Email" name="email" type="email" autocomplete="email" [required]="true" [problem]="emailProblem" />
        <app-field
          label="Password"
          name="password"
          type="password"
          autocomplete="new-password"
          [required]="true"
          hint="8 characters at least"
          [problem]="problem('input.password')"
        />
        <button [disabled]="form.pending">Create the account</button>
      </form>
      <p>Have an account? <a [href]="'/sign-in' + router.url.search">Sign in</a></p>
    </div>
  `,
})
export class SignUpPage {
  router = shop.router;
  form = new Submission();

  problem(path: string) {
    return issueAt(this.form.refusal, path);
  }

  // An email that is taken is a refusal of the whole form, and it is about this field.
  get emailProblem() {
    return this.form.refusal?.reason === 'EMAIL_TAKEN' ? this.form.refusal.message : this.problem('input.email');
  }

  send(event: Event) {
    const text = typedIn(event);
    const input = { name: text('name'), email: text('email'), password: text('password') };
    const next = safeNext(this.router.url.searchParams.get('next'));
    void this.form.run(() => signUp(input, next));
  }
}
