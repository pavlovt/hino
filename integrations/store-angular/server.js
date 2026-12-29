// One process for the whole store: `store-api` under /api, and the built app for every other address.
import { listen, serveApp } from 'hinojs/node';
import { startStore } from 'store-api';

const app = await startStore();

/**
 * What the API says to this visitor about `Query.admin`: 200, 401 or 403, and the cookies of its answer. It is asked as
 * a browser would ask it, so the rule is in one place, and a page of the admin that says 200 still shows only what the
 * API gives.
 * @param {import('hono').Context} c
 */
async function askAdmin(c) {
  const headers = new Headers({ 'content-type': 'application/json' });
  const cookie = c.req.header('cookie');
  if (cookie) headers.set('cookie', cookie);
  const body = JSON.stringify({ query: '{ admin { __typename } }' });
  // With `c.env`, the API sees the same connection.
  const answer = await app.hono.request('/api/graphql', { method: 'POST', headers, body }, c.env);
  const { data, errors } = await answer.json();
  return {
    status: data?.admin ? 200 : (errors?.[0]?.extensions?.status ?? 500),
    // The session is renewed by whichever request comes first after a day, and that can be this one.
    cookies: answer.headers.getSetCookie(),
  };
}

// The pages of the admin: the same file, with the status that the page will show. A guest is sent to sign in. Before
// `serveApp()`, which answers all that is left.
app.hono.get('/admin/*', async (c, next) => {
  const { status, cookies } = await askAdmin(c);
  const { pathname, search } = new URL(c.req.url);
  if (status === 401) c.res = c.redirect(`/sign-in?next=${encodeURIComponent(pathname + search)}`, 303);
  else await next();
  // Another visitor gets another status.
  c.header('cache-control', 'private, no-store');
  for (const cookie of cookies) c.header('set-cookie', cookie, { append: true });
  if (status !== 200 && status !== 401) c.res = new Response(c.res.body, { status, headers: c.res.headers });
});

// Angular puts the files whose names have a hash of their content beside index.html.
serveApp(app, { root: new URL('dist', import.meta.url), assets: /^\/[^/]+\.(?:js|css)$/ });

// `pnpm dev:api` gives the port as an argument: `ng serve` has the one of APP_URL there.
await listen(app, { port: Number(process.argv[2] ?? process.env.PORT ?? 3000) });
