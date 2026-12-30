import { tracker } from 'tracker-client/tracker.rune';

export function App() {
  const { user } = tracker.session;
  return (
    <header className="top">
      <div>
        <a href="/" className="brand">
          Tracker
        </a>
        {user !== undefined && <span className="muted">{user?.name ?? 'Signed out'}</span>}
        {user === null && <a href="/sign-in">Sign in</a>}
      </div>
    </header>
  );
}
