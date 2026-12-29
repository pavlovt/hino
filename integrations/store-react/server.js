// One process for the whole store: `store-api` under /api, and the built app for every other address.
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import { listen } from 'hinojs/node';
import { startStore } from 'store-api';

const root = fileURLToPath(new URL('dist', import.meta.url));
const app = await startStore();

// The API's own routes come first. What it does not know under /api is not a page.
app.hono.all('/api/*', (c) => c.notFound());

// The names of the built files have a hash of their content, so they never change.
app.hono.use('/assets/*', serveStatic({ root, onFound: (_, c) => c.header('cache-control', 'public, max-age=31536000, immutable') }));
app.hono.all('/assets/*', (c) => c.notFound());

// The app makes its pages in the browser, so every address has the same file. It is asked for again each time,
// or it would name files that a new build has not.
app.hono.get('*', serveStatic({ root, path: 'index.html', onFound: (_, c) => c.header('cache-control', 'no-cache') }));

// `pnpm dev:api` gives the port as an argument: Vite has the one of APP_URL there.
await listen(app, { port: Number(process.argv[2] ?? process.env.PORT ?? 3000) });
