// A tab of the tracker for the tests. What is on its screen is a component of the framework, of mount.tsx.
import { vi } from 'vitest';
import type { Browser } from './browser';

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Until it holds. Fails with what is on the screen. */
export async function until(holds: () => boolean) {
  const end = Date.now() + 5000;
  while (!holds()) {
    if (Date.now() > end) throw new Error(`Did not happen. On the screen: ${document.body.textContent}`);
    await pause();
  }
}

/** Long enough for a request too many, and for the event of a change. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
/** Long enough for the API to do it, and for nothing that comes late. */
settle.short = () => new Promise((resolve) => setTimeout(resolve, 60));

const open = new Set<{ close: () => void }>();
/** After each test. */
export function closeTabs() {
  for (const tab of open) tab.close();
  open.clear();
}

/**
 * Opens a tab at an address: the modules of the app anew, with nothing in memory, and the header, which stays. Two tabs
 * share the cookie of the browser and the `BroadcastChannel` of the origin, and not the address.
 */
export async function openTab(browser: Browser, address: string) {
  vi.stubGlobal('fetch', browser.fetch);
  vi.stubGlobal('scrollTo', () => {});
  window.history.replaceState(null, '', address);
  vi.resetModules();
  const { mount } = await import('./mount');
  const { tracker } = await import('../src/tracker.rune');
  const { api } = await import('../src/api');
  const { Frame } = await import('../src/frame.rune');
  const { Submission } = await import('../src/submission.rune');
  const { EntryPage } = await import('../src/entry.rune');
  const { ProjectsPage } = await import('../src/projects.rune');
  const { BoardPage } = await import('../src/board.rune');
  const { TaskPage } = await import('../src/task.rune');
  const { SettingsPage } = await import('../src/settings.rune');

  const mounted: { unmount: () => void }[] = [];
  const show: typeof mount = async (make, read) => {
    const component = await mount(make, read);
    let gone = false;
    const unmount = () => {
      if (!gone) component.unmount();
      gone = true;
    };
    mounted.push({ unmount });
    return { ...component, unmount };
  };
  const tab = {
    tracker,
    api,
    Submission,
    header: await show(
      () => new Frame(tracker),
      ({ tracker: { session } }) => (session.user === null ? 'nobody' : (session.user?.name ?? 'unknown')),
    ),
    path: () => tracker.router.url.pathname + tracker.router.url.search,
    // Each page, and the texts that it would show. `null` is a page that has nothing yet.
    entry: () => show(() => new EntryPage(tracker), () => null),
    projects: () =>
      show(
        () => new ProjectsPage(tracker),
        ({ failure, projects }) => failure ?? projects.current?.map(({ name, open, done }) => `${name} ${open}/${done}`) ?? null,
      ),
    board: () =>
      show(
        () => new BoardPage(tracker),
        ({ failure, project, tasks }) =>
          failure ?? (project.current ? [project.current.name, ...(tasks.current ?? []).map(({ title }) => title)] : null),
      ),
    task: () =>
      show(
        () => new TaskPage(tracker),
        ({ failure, task: { current: task }, project: { current: project } }) =>
          failure ??
          (task && project
            ? [project.name, task.title, task.status, ...task.comments.map(({ text }) => text), ...task.attachments.map(({ name }) => name)]
            : null),
      ),
    settings: () =>
      show(
        () => new SettingsPage(tracker),
        ({ failure, project: { current } }) => failure ?? (current ? [current.name, ...current.members.map(({ name }) => name)] : null),
      ),
    /** A form for a write, and what it says. */
    form: <Input = void>(write: (input: Input) => Promise<unknown>, ...fields: string[]) =>
      show(
        () => new Submission(write),
        (form) => ({
          ...(form.message === undefined ? {} : { message: form.message, status: form.refusal?.status }),
          ...Object.fromEntries(fields.map((field) => [field, form.messageFor(field)])),
        }),
      ),
    close: () => {
      for (const { unmount } of mounted.reverse()) unmount();
    },
  };
  open.add(tab);
  return tab;
}
export type Tab = Awaited<ReturnType<typeof openTab>>;
