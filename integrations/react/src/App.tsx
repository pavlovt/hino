import { useFactory } from '@re-runes/react';
import type { MouseEvent } from 'react';
import { Frame } from 'tracker-client/frame.rune';
import type { Router } from 'tracker-client/router.rune';
import { tracker } from 'tracker-client/tracker.rune';
import { Header } from './components/Header';
import { BoardPage } from './pages/BoardPage';
import { SignInPage, SignUpPage } from './pages/EntryPages';
import { MissingPage } from './pages/MissingPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { SettingsPage } from './pages/SettingsPage';
import { TaskPage } from './pages/TaskPage';

function pageFor(router: Router) {
  const { pathname } = router.url;
  if (pathname === '/projects') return <ProjectsPage />;
  if (pathname === '/sign-in') return <SignInPage />;
  if (pathname === '/sign-up') return <SignUpPage />;
  // By its key: a new page for another project or task, so that nothing typed and no message of the last one stays.
  const board = router.match('/projects/');
  if (board !== undefined) return <BoardPage key={board} />;
  const settings = router.match('/projects/', '/settings');
  if (settings !== undefined) return <SettingsPage key={settings} />;
  const task = router.match('/tasks/');
  if (task !== undefined) return <TaskPage key={task} />;
  return <MissingPage />;
}

/** Links are plain `<a>`: a click on one of the app's own changes the address and loads nothing. */
function follow(event: MouseEvent) {
  const link = (event.target as Element).closest('a');
  const other = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  if (!link || other || event.defaultPrevented || link.target) return;
  // A file is an address of the API, and not a page.
  if (link.origin !== window.location.origin || link.pathname.startsWith('/api/')) return;
  event.preventDefault();
  tracker.router.go(link.href);
}

export function App() {
  useFactory(() => new Frame(tracker));
  const { router } = tracker;
  return (
    <div style={{ display: 'contents' }} onClick={follow}>
      <Header />
      <main>{pageFor(router)}</main>
    </div>
  );
}
