// One process for the whole tracker: `tracker-api` under /api, and the built app for every other address.
import { listen, serveApp } from 'hinojs/node';
import { startTracker } from 'tracker-api';

const app = await startTracker();

serveApp(app, { root: new URL('dist', import.meta.url) });

// `pnpm dev:api` gives the port as an argument: Vite has the one of APP_URL there.
await listen(app, { port: Number(process.argv[2] ?? process.env.PORT ?? 3000) });
