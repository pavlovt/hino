// What nobody needs any more is stopped.
import { expect, test } from 'vitest';
import { board, setup } from './setup';
import { settle, until } from './tab';

const { ana } = setup();
const reads = (call: string) => call.startsWith('GET /api/projects/ID') && !call.endsWith('/changes');

test('a component that goes stops its requests', async () => {
  const { browser, id, openTab } = await ana();
  const tab = await openTab(board(id));
  await until(() => tab.header.text() === '"Ana"');
  browser.hold(reads);
  const page = await tab.board();
  await until(() => browser.asked.filter(({ call }) => reads(call)).length === 2);
  expect(browser.asked.filter(({ aborted }) => aborted)).toEqual([]);
  page.unmount();
  await until(() => browser.asked.filter(({ aborted, call }) => aborted && reads(call)).length === 2);
});

test('an address that leads away stops them too, before the component goes', async () => {
  const { browser, id, openTab } = await ana();
  const tab = await openTab(board(id));
  await until(() => tab.header.text() === '"Ana"');
  browser.hold(reads);
  const page = await tab.board();
  await until(() => browser.asked.filter(({ call }) => reads(call)).length === 2);
  tab.tracker.router.go('/projects');
  await until(() => browser.asked.filter(({ aborted, call }) => aborted && reads(call)).length === 2);
  expect(page.text()).toBe('null');
});

test('who leaves a project ends its stream, and hears nothing more', async () => {
  const { browser, id, client, openTab } = await ana();
  const tab = await openTab(board(id));
  const page = await tab.board();
  await until(() => page.text().includes('Website') && browser.streams().length === 1);
  tab.tracker.router.go('/projects');
  page.unmount();
  const [stream] = browser.streams();
  // It stays a moment, for a link to another page of the project.
  await settle();
  expect(stream!.aborted).toBe(false);
  await until(() => stream!.aborted);
  expect(await browser.during(() => client.projectTasks.create({ params: { projectId: id }, body: { title: 'Unheard' } }))).toEqual([]);
  expect(browser.streams()).toEqual([]);
  // Nobody said what changed meanwhile, so the board is asked for again.
  tab.tracker.router.go(board(id));
  const again = await tab.board();
  await until(() => again.text().includes('Unheard'));
});
