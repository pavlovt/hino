// A write is one request, and one load of what it changed.
import { expect, test } from 'vitest';
import { board, PROJECT, setup, TASK, TASKS } from './setup';
import { settle, until } from './tab';

const { ana, member } = setup();

test('a task that is added: one request, and one load of the board, also when its own event arrives', async () => {
  const { browser, id, openTab } = await ana();
  const tab = await openTab(board(id));
  const page = await tab.board();
  await until(() => page.text().includes('Draw the logo'));
  await settle();

  expect(await browser.during(() => page.made.add({ title: 'Correct the texts' }))).toEqual([PROJECT, TASKS, 'POST /api/projects/ID/tasks']);
  expect(page.text()).toContain('Correct the texts');

  // The event does arrive: without the id of the write in it, it loads the board a second time.
  browser.withoutWriteId = true;
  expect(await browser.during(() => page.made.add({ title: 'Once more' }))).toEqual([
    PROJECT,
    PROJECT,
    TASKS,
    TASKS,
    'POST /api/projects/ID/tasks',
  ]);
});

test('each write on the page of a task loads the page once', async () => {
  const { browser, id, tasks, openTab } = await ana();
  const tab = await openTab(`/tasks/${tasks[0]}`);
  const page = await tab.task();
  await until(() => page.text().includes('Write the texts'));
  await settle();
  const { made } = page;
  const values = { title: 'Write them', description: '', status: 'doing', assigneeId: null, dueOn: null } as const;

  for (const [call, write, shown] of [
    ['PATCH /api/tasks/ID', () => made.save(0, values), 'Write them'],
    ['POST /api/tasks/ID/comments', () => made.comment({ text: 'Started' }), 'Started'],
    ['POST /api/tasks/ID/attachments', () => made.attach({ file: new File(['two pages'], 'plan.txt') }), 'plan.txt'],
    ['DELETE /api/attachments/ID', () => made.detach(made.task.current!.attachments[0]!.id), 'Started'],
  ] as const) {
    expect(await browser.during(write), call).toEqual([PROJECT, TASK, call].sort());
    expect(page.text()).toContain(shown);
  }
  expect(page.text()).not.toContain('plan.txt');
  expect(tab.path()).toBe(`/tasks/${tasks[0]}`);

});

test('each write on the settings loads the project once', async () => {
  const { browser, id, openTab, client } = await ana();
  const { user: ben } = await member('Ben', { client, id });
  await client.projects.dismiss({ params: { id, userId: ben.id } });
  const tab = await openTab(`/projects/${id}/settings`);
  const page = await tab.settings();
  await until(() => page.text() === '["Website","Ana"]');
  await settle();

  expect(await browser.during(() => page.made.invite({ email: ben.email }))).toEqual([PROJECT, 'POST /api/projects/ID/members']);
  expect(page.text()).toBe('["Website","Ana","Ben"]');
  const [dismiss, project] = await browser.during(() => page.made.dismiss(ben.id));
  expect([dismiss?.replace(ben.id, 'ID'), project]).toEqual(['DELETE /api/projects/ID/members/ID', PROJECT]);
  expect(page.text()).toBe('["Website","Ana"]');
  expect(await browser.during(() => page.made.save({ name: 'Shop', description: '' }))).toEqual([PROJECT, 'PATCH /api/projects/ID']);
  expect(page.text()).toBe('["Shop","Ana"]');
});

test('a move is one request, and one that was made from an old page is refused', async () => {
  const { browser, id, openTab } = await ana();
  const tab = await openTab(board(id));
  const page = await tab.board();
  await until(() => page.text().includes('Write the texts'));
  await settle();
  const [task] = page.made.tasks.current!;
  expect(page.made.columns.map(({ tasks }) => tasks.length)).toEqual([2, 0, 0]);

  expect(await browser.during(() => page.made.move(task!, 'done'))).toEqual([PROJECT, TASKS, 'PATCH /api/tasks/ID']);
  expect(page.made.columns.map(({ tasks }) => tasks.length)).toEqual([1, 0, 1]);

  const again = await tab.form((status: 'doing') => page.made.move(task!, status));
  await again.made.run('doing');
  await until(() => again.text().includes('409'));
});

test('a new project leads to its board, and the list is asked for when it is shown next', async () => {
  const { browser, openTab } = await ana();
  const tab = await openTab('/projects');
  const list = await tab.projects();
  await until(() => list.text().includes('Website'));

  // The list is still there while the address is the board's, as in a framework that takes a component away later.
  const create = await browser.during(async () => {
    await list.made.create({ name: 'Garden' });
    await tab.board();
  });
  expect(create).toEqual([PROJECT, TASKS, 'POST /api/projects']);
  expect(tab.path()).toMatch(/^\/projects\/[\da-f-]{36}$/);
  expect(await browser.during(() => tab.tracker.router.go('/projects'))).toEqual(['GET /api/projects']);
  expect(list.text()).toBe('["Garden 0/0","Website 2/0"]');
});

test('a task that is deleted is not asked for again', async () => {
  const { browser, id, tasks, openTab } = await ana();
  const tab = await openTab(`/tasks/${tasks[0]}`);
  const page = await tab.task();
  await until(() => page.text().includes('Write the texts'));
  await settle();

  // Refused at first: the page goes on.
  const back = browser.answer((call) => call.startsWith('DELETE'), () => Response.json({ title: 'Service Unavailable', status: 503 }, { status: 503 }));
  const button = await tab.form<void>(page.made.remove);
  await button.made.run();
  await until(() => button.text().includes('Something went wrong'));
  await settle();
  back();
  expect(await browser.during(() => page.made.comment({ text: 'Still here' }))).toEqual([PROJECT, TASK, 'POST /api/tasks/ID/comments']);
  expect(page.text()).toContain('Still here');

  // Its event comes before the answer, while the page is still there.
  browser.late = (call) => call.startsWith('DELETE');
  const remove = await browser.during(async () => {
    expect(await button.made.run()).toBe(true);
    page.unmount();
    await tab.board();
  });
  expect(remove).toEqual(['DELETE /api/tasks/ID', PROJECT, TASKS]);
  expect(tab.path()).toBe(board(id));
  expect(page.seen.join()).not.toContain('404');
});

test('a project that is deleted is not asked for again', async () => {
  const { browser, id, openTab } = await ana();
  const tab = await openTab(`/projects/${id}/settings`);
  const page = await tab.settings();
  await until(() => page.text().includes('Website'));
  await settle();
  browser.late = (call) => call.startsWith('DELETE');
  const remove = await browser.during(async () => {
    await page.made.remove();
    page.unmount();
    const list = await tab.projects();
    await until(() => list.text() === '[]');
  });
  expect(remove).toEqual(['DELETE /api/projects/ID', 'GET /api/projects']);
  expect(tab.path()).toBe('/projects');
  expect(page.seen.join()).not.toContain('404');
});

test('a second click while the first is under way sends nothing', async () => {
  const { browser, id, openTab } = await ana();
  const tab = await openTab(board(id));
  const page = await tab.board();
  await until(() => page.text().includes('Website'));
  await settle();
  const form = await tab.form(page.made.add);
  const asked = await browser.during(async () => {
    const first = form.made.run({ title: 'Once' });
    expect(form.made.pending).toBe(true);
    expect(await form.made.run({ title: 'Twice' })).toBe(false);
    expect(await first).toBe(true);
  });
  expect(asked.filter((call) => call.startsWith('POST'))).toHaveLength(1);
  expect(page.text()).not.toContain('Twice');
});
