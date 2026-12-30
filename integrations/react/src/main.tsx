import { createRoot } from 'react-dom/client';
import 'tracker-ui/tracker.css';
import { tracker } from 'tracker-client/tracker.rune';
import { App } from './App';

if (tracker.router.url.pathname === '/') tracker.router.go('/projects', { replace: true });

createRoot(document.getElementById('root')!).render(<App />);
