import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { Browser, nodeForms, startApi } from './browser';
import { closeTabs, openTab } from './tab';

/** The API of a file of tests, and what most of them begin with. */
export function setup() {
  let api: Awaited<ReturnType<typeof startApi>>;
  beforeAll(async () => {
    api = await startApi();
    for (const [name, made] of Object.entries(await nodeForms())) vi.stubGlobal(name, made);
  });
  afterEach(closeTabs);
  const browsers: Browser[] = [];
  afterAll(() => {
    for (const browser of browsers) browser.offline = true;
    return api.stop();
  });

  const browser = () => {
    const made = new Browser(api.app);
    browsers.push(made);
    return made;
  };
  /** Ana has signed in, and has a project with two tasks. */
  const ana = async () => {
    const hers = browser();
    const user = await hers.signUp('Ana');
    const client = hers.client();
    const { id } = await client.projects.create({ body: { name: 'Website' } });
    const add = async (title: string) => (await client.projectTasks.create({ params: { projectId: id }, body: { title } })).id;
    const tasks = [await add('Write the texts'), await add('Draw the logo')] as const;
    return { browser: hers, user, client, id, tasks, openTab: (path: string) => openTab(hers, path) };
  };
  /** Somebody else, with a browser of their own, who is a member of the project. */
  const member = async (name: string, project: Pick<Awaited<ReturnType<typeof ana>>, 'client' | 'id'>) => {
    const theirs = browser();
    const user = await theirs.signUp(name);
    await project.client.projects.invite({ params: { id: project.id }, body: { email: user.email } });
    return { browser: theirs, user, client: theirs.client() };
  };
  return { browser, ana, member };
}

export const board = (id: string) => `/projects/${id}`;
export const [PROJECT, TASKS, TASK] = ['GET /api/projects/ID', 'GET /api/projects/ID/tasks', 'GET /api/tasks/ID'];
