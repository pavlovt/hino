import { useFactory } from '@re-runes/react';
import { Submission } from 'tracker-client/submission.rune';
import { tracker } from 'tracker-client/tracker.rune';

export function Header() {
  const { user } = tracker.session;
  return (
    <header className="top">
      <div>
        <a href="/projects" className="brand">
          Tracker
        </a>
        {user && (
          <>
            <span className="muted">{user.name}</span>
            <SignOut />
          </>
        )}
        {/* `undefined` is not known yet. */}
        {user === null && <a href="/sign-in">Sign in</a>}
      </div>
    </header>
  );
}

function SignOut() {
  const leaving = useFactory(() => new Submission(tracker.session.leave));
  return (
    <>
      <button type="button" className="quiet slim" disabled={leaving.pending} onClick={() => void leaving.run()}>
        Sign out
      </button>
      {leaving.message && (
        <span className="error" role="alert">
          {leaving.message}
        </span>
      )}
    </>
  );
}
