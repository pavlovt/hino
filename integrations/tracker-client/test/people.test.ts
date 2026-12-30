// Nothing of one person is left for the next.
import { expect, test } from 'vitest';
import { person } from './browser';
import { board, setup } from './setup';
import { settle, until } from './tab';

const { ana, browser: newBrowser } = setup();
const HERS = /Ana|Website|texts|logo/;
const isData = (call: string) => /^GET \/api\/(projects|tasks)/.test(call);

/** Ana has her list and her board in the tab, and the board is open. */
async function atHerBoard() {
  const project = await ana();
  const tab = await project.openTab('/projects');
  const list = await tab.projects();
  await until(() => list.text().includes('Website'));
  tab.tracker.router.go(board(project.id));
  list.unmount();
  const page = await tab.board();
  await until(() => page.text().includes('Draw the logo'));
  await settle();
  return { ...project, tab, page };
}

test('a second person in the same tab sees nothing of the first, at no moment', async () => {
  const { browser, id, tab, page } = await atHerBoard();
  // Asked of her page while she goes: nothing in vain.
  const before = page.seen.length;
  expect(await browser.during(() => tab.tracker.session.leave())).toEqual(['POST /api/auth/sign-out']);
  expect(tab.path()).toBe('/sign-in');
  expect(page.seen.slice(before).join()).not.toMatch(HERS);
  page.unmount();

  const header = tab.header.seen.length;
  const entry = await tab.entry();
  await entry.made.signUp(person('Ben'));
  await until(() => tab.path() === '/projects');
  entry.unmount();
  const list = await tab.projects();
  await until(() => list.text() === '[]');
  // The address of her board, which he may have from her: not her answer, which was new a moment ago.
  tab.tracker.router.go(board(id));
  list.unmount();
  const hers = await tab.board();
  await until(() => hers.text() === '404');
  expect([...list.seen, ...hers.seen, ...tab.header.seen.slice(header)].join()).not.toMatch(HERS);
  expect(tab.header.text()).toBe('"Ben"');
});

test('her answers are not in the memory of the tab', async () => {
  const { user, id, tab, page } = await atHerBoard();
  const { calls } = await import('../src/api');
  const kept = () => tab.api.peek({ ...calls.projects.get.request({ params: { id } }), cache: { scope: user.id } } as never);
  expect(await kept()).toBeTruthy();
  await tab.tracker.session.leave();
  page.unmount();
  await settle();
  expect(await kept()).toBeUndefined();
});

test('an answer that comes after she has gone is not shown, and a write leads nowhere', async () => {
  const { browser, openTab, client } = await ana();
  const tab = await openTab('/projects');
  const page = await tab.projects();
  await until(() => page.text().includes('Website'));
  // The API has done both, and the answers are under way.
  browser.late = (call) => call.endsWith('/api/projects');
  const write = page.made.create({ name: 'Her garden' });
  void page.made.projects.refetch();
  await settle.short();
  expect(await client.projects.list()).toHaveLength(2);
  const before = page.seen.length;
  await tab.tracker.session.leave();
  await write;
  await settle();
  expect(tab.path()).toBe('/sign-in');
  expect(page.seen.slice(before).join()).not.toMatch(/Website|garden/);
});

test('a sign-out in another tab empties this one, and leads it to the sign-in', async () => {
  const { browser, tab, page, openTab } = await atHerBoard();
  const other = await openTab('/projects');
  await until(() => other.header.text() === '"Ana"');
  const before = page.seen.length;
  const asked = await browser.during(() => other.tracker.session.leave());
  await until(() => tab.path() === '/sign-in');
  expect(tab.header.text()).toBe('"nobody"');
  expect(page.seen.slice(before).join()).not.toMatch(HERS);
  expect(asked.filter(isData)).toEqual([]);
});

test('a sign-in of another person in another tab makes this one theirs', async () => {
  const { tab, page, openTab } = await atHerBoard();
  const other = await openTab('/projects');
  await until(() => other.header.text() === '"Ana"');
  const before = page.seen.length;
  await other.tracker.session.enter('sign-up', person('Ben'));
  await until(() => tab.header.text() === '"Ben"');
  // It is not his project.
  await until(() => page.text() === '404');
  expect(page.seen.slice(before).join()).not.toMatch(HERS);
});

test('a page that Back restores after a sign-out shows nothing of her, not even until the answer', async () => {
  const { browser, tab, page } = await atHerBoard();
  // Out of the hearing of this tab, as while the browser keeps a page.
  await browser.post('/api/auth/sign-out', {});
  const go = browser.hold((call) => call === 'GET /api/me');
  const before = page.seen.length;
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await until(() => tab.header.text() === '"unknown"' && page.text() === 'null');
  go();
  await until(() => tab.path() === '/sign-in');
  expect(tab.header.text()).toBe('"nobody"');
  expect(page.seen.slice(before).join()).not.toMatch(HERS);
});

test('another person came where no tab heard of it: the next page is theirs', async () => {
  const { browser, tab, page } = await atHerBoard();
  await browser.post('/api/auth/sign-out', {});
  await browser.signUp('Ben');
  await new Promise((resolve) => setTimeout(resolve, 1000));
  tab.tracker.router.go('/projects');
  page.unmount();
  // Her list is among the kept answers, and new enough to be shown. His is still under way.
  const go = browser.hold((call) => call === 'GET /api/projects');
  const list = await tab.projects();
  await until(() => tab.header.text() === '"Ben"');
  await until(() => list.text() === 'null');
  const before = list.seen.lastIndexOf('null');
  go();
  await until(() => list.text() === '[]');
  await settle();
  expect(list.seen.slice(before).join()).not.toMatch(HERS);
});

test('a session that has ended leads to the sign-in at the first refusal, and is asked about once', async () => {
  const { browser, client, id, tab, page } = await atHerBoard();

  // A change of her project is what has the page ask. The one who makes it still has a session.
  const ben = newBrowser();
  const { email } = await ben.signUp('Ben');
  await client.projects.invite({ params: { id }, body: { email } });
  await settle();
  await browser.post('/api/auth/sign-out', {});
  browser.asked = [];
  await ben.client().projectTasks.create({ params: { projectId: id }, body: { title: 'x' } });
  await until(() => tab.path() === '/sign-in');
  await settle();
  expect(browser.calls().filter((call) => call === 'GET /api/me')).toHaveLength(1);
  expect(page.text()).toBe('null');

});

test('an API that cannot say who is here is a failure, and not a sign-out', async () => {
  const { browser, openTab } = await ana();
  browser.answer((call) => call === 'GET /api/me', () => Response.json({ title: 'Service Unavailable', status: 503 }, { status: 503 }));
  const tab = await openTab('/projects');
  const page = await tab.projects();
  await until(() => page.text() === '503');
  await settle();
  expect(tab.path()).toBe('/projects');
  expect(browser.calls().filter(isData)).toEqual([]);
});

test('each page asks who is here, unless one did a second ago', async () => {
  const { browser, id, tab } = await atHerBoard();
  const asks = async (path: string) => {
    browser.asked = [];
    tab.tracker.router.go(path);
    await settle();
    return browser.calls().filter((call) => call === 'GET /api/me').length;
  };
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(await asks('/projects')).toBe(1);
  expect(await asks(board(id))).toBe(0);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  // Another filter is no other page.
  expect(await asks(`${board(id)}?search=x`)).toBe(0);
});
