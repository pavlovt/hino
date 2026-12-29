// One process for the whole store: `store-api` under /api, and the built app for every other address.
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import { listen } from 'hinojs/node';
import { startStore } from 'store-api';

const root = fileURLToPath(new URL('dist', import.meta.url));
const app = await startStore();

// The API's own routes come first. What it does not know under /api is not a page.
app.hono.all('/api/*', (c) => c.notFound());

// The names of the built scripts and styles have a hash of their content, so they never change. Angular puts them beside
// index.html.
const built = '/:file{[^/]+\\.(?:js|css)}';
app.hono.use(built, serveStatic({ root, onFound: (_, c) => c.header('cache-control', 'public, max-age=31536000, immutable') }));
app.hono.all(built, (c) => c.notFound());

/**
 * What the API says to this visitor about `Query.admin`: 200, 401 or 403. It is asked as a browser would ask it, so the
 * rule is in one place, and a page of the admin that says 200 still shows only what the API gives.
 * @param {import('hono').Context} c
 * @returns the status, and the cookies of that answer: better-auth renews a session as it reads it, and the cookie with
 * the new age has to reach the browser.
 */
async function adminStatus(c) {
  const headers = new Headers({ 'content-type': 'application/json' });
  const cookie = c.req.header('cookie');
  if (cookie) headers.set('cookie', cookie);
  const body = JSON.stringify({ query: '{ admin { __typename } }' });
  // With `c.env`, the API sees the same connection.
  const answer = await app.hono.request('/api/graphql', { method: 'POST', headers, body }, c.env);
  const { data, errors } = await answer.json();
  const status = data?.admin ? 200 : (errors?.[0]?.extensions?.status ?? 500);
  return { status, cookies: answer.headers.getSetCookie() };
}

// The pages of the admin: the same file, with the status that the page will show. A guest is sent to sign in.
app.hono.get('/admin/*', async (c, next) => {
  const { status, cookies } = await adminStatus(c);
  const { pathname, search } = new URL(c.req.url);
  const keep = () => cookies.forEach((value) => c.header('set-cookie', value, { append: true }));
  if (status === 401) {
    keep();
    return c.redirect(`/sign-in?next=${encodeURIComponent(pathname + search)}`, 303);
  }
  await next();
  // Another visitor gets another status.
  c.header('cache-control', 'private, no-store');
  keep();
  if (status !== 200) c.res = new Response(c.res.body, { status, headers: c.res.headers });
});

// The app makes its pages in the browser, so every address has the same file. It is asked for again each time,
// or it would name files that a new build has not.
app.hono.get('*', serveStatic({ root, path: 'index.html', onFound: (_, c) => c.header('cache-control', 'no-cache') }));

// `pnpm dev:api` gives the port as an argument: Vite has the one of APP_URL there.
await listen(app, { port: Number(process.argv[2] ?? process.env.PORT ?? 3000) });
