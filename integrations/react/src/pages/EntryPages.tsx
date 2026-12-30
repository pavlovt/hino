import { useFactory } from '@re-runes/react';
import { type Credentials, EntryPage } from 'tracker-client/entry.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { ActionForm } from '../components/ActionForm';

const credentialsOf = (form: FormData) => Object.fromEntries(form) as Credentials;

export function SignInPage() {
  const page = useFactory(() => new EntryPage(tracker));
  return (
    <div className="panel narrow stack">
      <title>Sign in · Tracker</title>
      <h1>Sign in</h1>
      <ActionForm className="stack" write={page.signIn} input={credentialsOf} label="Sign in">
        <EmailField />
        <PasswordField autoComplete="current-password" />
      </ActionForm>
      <p className="small muted">
        No account yet? <a href="/sign-up">Sign up</a>
      </p>
    </div>
  );
}

export function SignUpPage() {
  const page = useFactory(() => new EntryPage(tracker));
  return (
    <div className="panel narrow stack">
      <title>Sign up · Tracker</title>
      <h1>Sign up</h1>
      <ActionForm className="stack" write={page.signUp} input={credentialsOf} label="Sign up">
        <label>
          Name <input name="name" autoComplete="name" required />
        </label>
        <EmailField />
        <PasswordField autoComplete="new-password" />
      </ActionForm>
      <p className="small muted">
        Already have an account? <a href="/sign-in">Sign in</a>
      </p>
    </div>
  );
}

function EmailField() {
  return (
    <label>
      Email <input name="email" type="email" autoComplete="email" required />
    </label>
  );
}

function PasswordField({ autoComplete }: { autoComplete: string }) {
  return (
    <label>
      Password <input name="password" type="password" minLength={8} autoComplete={autoComplete} required />
    </label>
  );
}
