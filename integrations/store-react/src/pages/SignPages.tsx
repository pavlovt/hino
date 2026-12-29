import type { FormEvent } from 'react';
import { useFactory } from '@re-runes/react';
import { Field } from '../components/Field';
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

const typedIn = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  return (name: string) => String(form.get(name) ?? '');
};

export function SignInPage() {
  const { url } = shop.router;
  const form = useFactory(() => new Submission());
  const { refusal } = form;

  function send(event: FormEvent<HTMLFormElement>) {
    const text = typedIn(event);
    void form.run(() =>
      signIn({ email: text('email'), password: text('password') }, safeNext(url.searchParams.get('next'))),
    );
  }

  return (
    <div className="acc">
      <title>Sign in | Hino Store</title>
      <h1>Sign in</h1>
      {refusal && (
        <p className="problem" role="alert">
          {refusal.message}
        </p>
      )}
      <form className="fields" onSubmit={send}>
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          required
          problem={issueAt(refusal, 'email')}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          problem={issueAt(refusal, 'password')}
        />
        <button disabled={form.pending}>Sign in</button>
      </form>
      <p>
        No account yet? <a href={`/sign-up${url.search}`}>Create one</a>
      </p>
    </div>
  );
}

export function SignUpPage() {
  const { url } = shop.router;
  const form = useFactory(() => new Submission());
  const { refusal } = form;

  function send(event: FormEvent<HTMLFormElement>) {
    const text = typedIn(event);
    const input = { name: text('name'), email: text('email'), password: text('password') };
    void form.run(() => signUp(input, safeNext(url.searchParams.get('next'))));
  }

  return (
    <div className="acc">
      <title>Create an account | Hino Store</title>
      <h1>Create an account</h1>
      {refusal && (
        <p className="problem" role="alert">
          {refusal.message}
        </p>
      )}
      <form className="fields" onSubmit={send}>
        <Field label="Name" name="name" autoComplete="name" required problem={issueAt(refusal, 'input.name')} />
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          // An email that is taken is a refusal of the whole form, and it is about this field.
          problem={refusal?.reason === 'EMAIL_TAKEN' ? refusal.message : issueAt(refusal, 'input.email')}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          hint="8 characters at least"
          problem={issueAt(refusal, 'input.password')}
        />
        <button disabled={form.pending}>Create the account</button>
      </form>
      <p>
        Have an account? <a href={`/sign-in${url.search}`}>Sign in</a>
      </p>
    </div>
  );
}
