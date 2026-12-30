import { me } from 'tracker-client/session.rune';

export function App() {
  const answer = me.current;
  return (
    <header className="top">
      <div>
        <a href="/" className="brand">
          Tracker
        </a>
        {answer && <span className="muted">{answer.user?.name ?? 'Signed out'}</span>}
        {answer && !answer.user && <a href="/sign-in">Sign in</a>}
      </div>
    </header>
  );
}
