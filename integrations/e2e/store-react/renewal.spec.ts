// The session is renewed once a day, by whichever request comes first. That can be the server's own question before a page
// of the admin. No browser: a server of its own, whose clock the test moves.
import { type ChildProcess, fork } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admin, expect, PASSWORD, test } from './page.js';

const PORT = 4510;
const address = `http://localhost:${PORT}`;
const DAY = 24 * 60 * 60 * 1000;

/** Runs before the server: a message says by how many milliseconds the clock is ahead. */
const clock = `
  let ahead = 0;
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...args) { args.length ? super(...args) : super(Real.now() + ahead); }
    static now() { return Real.now() + ahead; }
  };
  process.on('message', (ms) => { ahead = ms; process.send('moved'); });
`;

let server: ChildProcess;
test.beforeAll(async () => {
  // The store of the project that runs: each has a server.js of its own.
  const folder = test.info().project.name.replace(/-resources$/, '');
  server = fork('server.js', {
    cwd: join(import.meta.dirname, '../..', folder),
    execArgv: ['--import', `data:text/javascript,${encodeURIComponent(clock)}`],
    stdio: 'ignore',
    env: {
      ...process.env,
      PORT: String(PORT),
      APP_URL: address,
      BETTER_AUTH_SECRET: 'only-for-the-browser-tests-0123456789',
      DEVELOPMENT: 'true',
      DATA_DIR: mkdtempSync(join(tmpdir(), `${folder}-renewal-`)),
    },
  });
  await expect.poll(() => fetch(address).then((answer) => answer.status, () => 0), { timeout: 60_000 }).toBe(200);
});
test.afterAll(() => {
  server.kill();
});

test('a session that is renewed before a page of the admin reaches the browser', async () => {
  const signedIn = await fetch(`${address}/api/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: address },
    body: JSON.stringify({
      query: 'mutation ($email: String!, $password: String!) { signIn(email: $email, password: $password) { viewer { id } } }',
      variables: { email: admin.email, password: PASSWORD },
    }),
  });
  const cookies = signedIn.headers.getSetCookie().map((cookie) => cookie.split(';')[0]!);
  const session = cookies.find((cookie) => cookie.includes('session_token'))!;
  const open = () => fetch(`${address}/admin`, { headers: { cookie: session }, redirect: 'manual' });
  expect((await open()).headers.getSetCookie()).toEqual([]);

  const moved = new Promise((resolve) => server.once('message', resolve));
  server.send(2 * DAY);
  await moved;
  const answer = await open();
  expect(answer.status).toBe(200);
  expect(answer.headers.getSetCookie().filter((cookie) => cookie.startsWith(session))).toHaveLength(1);
  expect(answer.headers.get('cache-control')).toBe('private, no-store');
});
