// A browser for the tests: one cookie for all of its tabs, and a `fetch` that reaches the real API in this process and
// writes down each request. Nothing here knows the framework.
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTracker } from 'tracker-api';
import { trackerClient } from 'tracker-api/client';

const origin = 'http://localhost:3000';
type App = Awaited<ReturnType<typeof startTracker>>;

export async function startApi() {
  const dir = await mkdtemp(join(tmpdir(), 'tracker-client-'));
  const app = await startTracker({
    DATA_DIR: dir,
    MIGRATIONS_DIR: '../api/migrations',
    BETTER_AUTH_SECRET: 'for-tests-only-0123456789abcdefgh',
    APP_URL: origin,
  });
  return {
    app,
    stop: async () => {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

const later = () =>
  new TransformStream<Uint8Array, Uint8Array>({
    async transform(part, controller) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      controller.enqueue(part);
    },
  });

/** The forms and files of Node, which the API in this process reads. A request with one of jsdom is sent empty. */
export async function nodeForms() {
  const form = await new Response(new URLSearchParams()).formData();
  return { FormData: form.constructor, File: NodeFile, Blob: NodeBlob, Uint8Array: Object.getPrototypeOf(Buffer) };
}

/** A request of a tab. The ids are left out of `call`, as in e2e/cache.spec.ts. */
export type Asked = { call: string; path: string; aborted: boolean; headers: Headers };

export class Browser {
  #cookies = new Map<string, string>();
  #app: App;
  #held: { matches: (call: string) => boolean; until: Promise<void> }[] = [];
  #answers: { matches: (call: string) => boolean; answer: () => Response }[] = [];
  asked: Asked[] = [];
  /** Which answers come late: the API has done it, and the tab does not know yet. Later than the event of a write. */
  late: (call: string) => boolean = () => false;
  /** Takes the id of a write from it, as if the client gave none. */
  withoutWriteId = false;
  /** Nothing is reached any more: a stream that is opened again finds no API that has stopped. */
  offline = false;

  constructor(app: App) {
    this.#app = app;
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (this.offline) throw new TypeError('Failed to fetch');
    const request = input instanceof Request ? input : undefined;
    const signal = init?.signal ?? request?.signal ?? undefined;
    const url = new URL(request?.url ?? String(input), origin);
    const method = init?.method ?? request?.method ?? 'GET';
    const headers = new Headers(init?.headers ?? request?.headers);
    const call = `${method} ${url.pathname}${url.search}`.replace(/[\da-f]{8}-[\da-f-]{27}/g, 'ID');
    const entry: Asked = { call, path: url.pathname, aborted: false, headers };
    this.asked.push(entry);
    const gone = new Promise<never>((_, reject) => {
      const stop = () => {
        entry.aborted = true;
        reject(new DOMException('Aborted', 'AbortError'));
      };
      if (signal?.aborted) stop();
      signal?.addEventListener('abort', stop);
    });
    const answered = async () => {
      for (const { matches, until } of this.#held) if (matches(call)) await until;
      const instead = this.#answers.find(({ matches }) => matches(call));
      if (instead) return instead.answer();
      const sent = new Headers(headers);
      if (this.withoutWriteId) sent.delete('x-torioki-write');
      sent.set('origin', origin);
      sent.set('cookie', this.cookie);
      const body = init?.body ?? (request?.body ? await request.arrayBuffer() : undefined);
      const answer = await this.#app.request(url.href, { method, headers: sent, body, signal: signal ?? undefined });
      if (this.late(call)) await new Promise((resolve) => setTimeout(resolve, 150));
      for (const cookie of answer.headers.getSetCookie()) {
        const [pair = ''] = cookie.split(';');
        const at = pair.indexOf('=');
        if (/max-age=0/i.test(cookie)) this.#cookies.delete(pair.slice(0, at));
        else this.#cookies.set(pair.slice(0, at), pair.slice(at + 1));
      }
      // Over a network the event of a write comes after its answer, and here it would come before it.
      return url.pathname.endsWith('/changes') && answer.body ? new Response(answer.body.pipeThrough(later()), answer) : answer;
    };
    return Promise.race([answered(), gone]);
  };

  get cookie() {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  /**
   * What the tabs ask for while `work` is done, and a while after it: a request too many comes late, and so does the event
   * of a change. Not the streams, and not who is here, which each page asks unless one did a second ago.
   */
  async during(work: () => unknown): Promise<string[]> {
    this.asked = [];
    await work();
    await new Promise((resolve) => setTimeout(resolve, 250));
    return this.calls().filter((call) => call !== 'GET /api/me' && !call.endsWith('/changes')).sort();
  }

  calls = () => this.asked.map(({ call }) => call);
  streams = () => this.asked.filter(({ call }) => call.endsWith('/changes'));

  /** Keeps back the requests that match, until the function that it gives is called. */
  hold(matches: (call: string) => boolean): () => void {
    let go!: () => void;
    const held = { matches, until: new Promise<void>((resolve) => (go = resolve)) };
    this.#held.push(held);
    return () => {
      this.#held.splice(this.#held.indexOf(held), 1);
      go();
    };
  }

  /** Answers the requests that match in place of the API, until the function that it gives is called. */
  answer(matches: (call: string) => boolean, answer: () => Response): () => void {
    const entry = { matches, answer };
    this.#answers.push(entry);
    return () => void this.#answers.splice(this.#answers.indexOf(entry), 1);
  }

  /** The typed client with this browser's cookie, for what happens outside the tabs. It is not counted. */
  client() {
    return trackerClient({
      baseUrl: origin,
      headers: { cookie: this.cookie, origin },
      fetch: async (input, init) => this.#app.request(input as string, init),
    });
  }

  /** Signs in or up where no tab hears of it. */
  async post(path: string, body: unknown) {
    const answer = await this.fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`);
  }

  async signUp(name: string) {
    await this.post('/api/auth/sign-up/email', person(name));
    const { user } = await this.client().account.me();
    return user!;
  }
}

let count = 0;
/** An address of its own for each. */
export const person = (name: string) => ({
  name,
  email: `${name.toLowerCase()}${++count}@example.com`,
  password: 'correct horse battery',
});
