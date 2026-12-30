// What others do, and what is not asked for again.
import { expect, test } from 'vitest';
import { board, PROJECT, setup, TASK, TASKS } from './setup';
import { settle, until } from './tab';

const { ana, member } = setup();

test("another person's change is shown, with one load", async () => {
  const project = await ana();
  const { browser, id, tasks, openTab } = project;
  const ben = await member('Ben', project);
  const tab = await openTab(board(id));
  const page = await tab.board();
  await until(() => page.text().includes('Draw the logo'));
  await settle();
  const add = () => ben.client.projectTasks.create({ params: { projectId: id }, body: { title: 'From Ben' } });
  expect(await browser.during(add)).toEqual([PROJECT, TASKS]);
  expect(page.text()).toContain('From Ben');

  // The page of a task takes the stream over: no second one, and again one load.
  page.unmount();
  tab.tracker.router.go(`/tasks/${tasks[0]}`);
  const task = await tab.task();
  await until(() => task.text().includes('Write the texts'));
  await settle();
  const comment = () => ben.client.tasks.comment({ params: { id: tasks[0] }, body: { text: 'Good luck' } });
  expect(await browser.during(comment)).toEqual([PROJECT, TASK]);
  expect(task.text()).toContain('Good luck');
  expect(browser.streams()).toEqual([]);
});

test('a filter that was shown is not asked for again, until something changes', async () => {
  const { browser, id, client, openTab } = await ana();
  const tab = await openTab(board(id));
  const page = await tab.board();
  await until(() => page.text().includes('Draw the logo'));
  await settle();
  const texts = 'GET /api/projects/ID/tasks?search=texts';
  const before = page.seen.length;
  expect(await browser.during(() => page.made.filter({ search: 'texts', assignee: '' }))).toEqual([texts]);
  expect(tab.path()).toBe(`${board(id)}?search=texts`);
  expect(page.text()).toBe('["Website","Write the texts"]');
  // The tasks of the last filter stay until the new ones are there: the page never shows none.
  expect(page.seen.slice(before)).not.toContain('["Website"]');
  expect(await browser.during(() => page.made.filter({}))).toEqual([]);
  expect(await browser.during(() => page.made.filter({ search: 'texts' }))).toEqual([]);

  const add = () => client.projectTasks.create({ params: { projectId: id }, body: { title: 'Correct the texts' } });
  expect(await browser.during(add)).toEqual([PROJECT, texts]);
  expect(page.text()).toContain('Correct the texts');
  expect(await browser.during(() => page.made.filter({}))).toEqual([TASKS]);
});

test('the pages of a project share their answers and one stream', async () => {
  const { browser, id, tasks, openTab } = await ana();
  const tab = await openTab(board(id));
  let page: { unmount: () => void } = await tab.board();
  await settle();
  const open = (path: string, make: () => Promise<typeof page>) =>
    browser.during(async () => {
      tab.tracker.router.go(path);
      page.unmount();
      page = await make();
    });
  expect(await open(`${board(id)}/settings`, tab.settings)).toEqual([]);
  expect(await open(`/tasks/${tasks[0]}`, tab.task)).toEqual([TASK]);
  expect(browser.streams()).toEqual([]);
  expect(await open(board(id), tab.board)).toEqual([]);
  expect(await open(`/tasks/${tasks[0]}`, tab.task)).toEqual([]);
});

test('a page stays when loading it again fails, and goes when it is refused', async () => {
  const { browser, tasks, client, openTab } = await ana();
  const tab = await openTab(`/tasks/${tasks[0]}`);
  const page = await tab.task();
  await until(() => page.text().includes('Write the texts'));
  await settle();
  const comment = (text: string) => client.tasks.comment({ params: { id: tasks[0] }, body: { text } });
  const back = browser.answer((call) => call === TASK, () => Response.json({ title: 'Service Unavailable', status: 503 }, { status: 503 }));
  expect(await browser.during(() => comment('While it fails'))).toContain(TASK);
  expect(page.text()).toBe('["Website","Write the texts","todo"]');
  back();
  await browser.during(() => comment('It works again'));
  expect(page.text()).toBe('["Website","Write the texts","todo","While it fails","It works again"]');

  await client.tasks.remove({ params: { id: tasks[0] } });
  await until(() => page.text() === '404');
});
