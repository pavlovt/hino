// What the API refuses is shown, with the field that it is about.
import { expect, test } from 'vitest';
import { person } from './browser';
import { board, setup } from './setup';
import { openTab, settle, until } from './tab';

const { ana, browser: newBrowser, member } = setup();

test('a value that is refused is said at its field, and nothing is loaded', async () => {
  const { browser, id, openTab } = await ana();
  const tab = await openTab('/projects');
  const list = await tab.projects();
  await until(() => list.text().includes('Website'));
  const form = await tab.form(list.made.create, 'name', 'description');
  expect(await browser.during(() => form.made.run({ name: '   ', description: 'x'.repeat(1001) }))).toEqual(['POST /api/projects']);
  const { name, description, status, message } = JSON.parse(form.text());
  expect({ name, status }).toEqual({ name: 'Give the project a name', status: 400 });
  expect(description).toEqual(expect.any(String));
  expect(message).toBe(`${name}. ${description}`);
  expect(tab.path()).toBe('/projects');

  // It goes when the next one is accepted.
  expect(await form.made.run({ name: 'Garden', description: '' })).toBe(true);
  await until(() => form.text() === '{}');

  tab.tracker.router.go(`${board(id)}/settings`);
  const settings = await tab.settings();
  await until(() => settings.text().includes('Website'));
  const invite = await tab.form(settings.made.invite, 'email');
  await invite.made.run({ email: 'nobody' });
  await until(() => invite.text().includes('"email":"Enter an email address"'));
  // Refused for what it says and not for how it is written: no field.
  await invite.made.run({ email: 'nobody@example.com' });
  await until(() => invite.text() === '{"message":"Nobody has signed up with nobody@example.com","status":404}');
});

test('what one may not do is said, and the page stays', async () => {
  const project = await ana();
  const ben = await member('Ben', project);
  const tab = await openTab(ben.browser, `${board(project.id)}/settings`);
  const page = await tab.settings();
  await until(() => page.text().includes('Website'));
  const form = await tab.form(page.made.save, 'name');
  await form.made.run({ name: 'Mine', description: '' });
  await until(() => form.text().includes('"status":403'));
  expect(JSON.parse(form.text()).name).toBeUndefined();
  expect(page.text()).toBe('["Website","Ana","Ben"]');
});

test('a project of others is not there, and is not followed', async () => {
  const { id } = await ana();
  const eve = newBrowser();
  await eve.signUp('Eve');
  for (const path of [board(id), board('no-id')]) {
    const tab = await openTab(eve, path);
    const page = await tab.board();
    await until(() => page.text() === '404');
    // A stream that is let go stays a second, for the next page of the project.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const before = eve.streams().length;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(eve.streams()).toHaveLength(before);
    tab.close();
  }
  expect(eve.streams().every(({ aborted }) => aborted)).toBe(true);
});

test('a sign-in that is refused says why, and one that is accepted leads to the projects', async () => {
  const { user, browser } = await ana();
  const tab = await openTab(newBrowser(), '/sign-in');
  const entry = await tab.entry();
  await until(() => tab.header.text() === '"nobody"');
  const form = await tab.form(entry.made.signIn);
  await form.made.run({ email: user.email, password: 'not the one' });
  await until(() => form.text() === '{"message":"Invalid email or password","status":401}');
  expect(tab.path()).toBe('/sign-in');
  expect(await form.made.run({ email: user.email, password: person('').password })).toBe(true);
  await until(() => tab.path() === '/projects');
  expect(tab.header.text()).toBe('"Ana"');
  expect(browser.asked).not.toEqual([]);
});

test('a sign-out that fails says so, and nobody has left', async () => {
  const { browser, openTab } = await ana();
  const tab = await openTab('/projects');
  const page = await tab.projects();
  await until(() => page.text().includes('Website'));
  const button = await tab.form<void>(tab.tracker.session.leave);
  const back = browser.answer((call) => call.endsWith('/sign-out'), () => Response.json({ title: 'Service Unavailable', status: 503 }, { status: 503 }));
  await button.made.run();
  await until(() => button.text() === '{"message":"Something went wrong"}');
  back();
  const lost = browser.answer((call) => call.endsWith('/sign-out'), () => { throw new TypeError('Failed to fetch') });
  await button.made.run();
  await until(() => button.text() === '{"message":"Something went wrong"}');
  lost();
  expect([tab.path(), tab.header.text(), page.text()]).toEqual(['/projects', '"Ana"', '["Website 2/0"]']);
  expect(await button.made.run()).toBe(true);
  await until(() => tab.path() === '/sign-in');
});
