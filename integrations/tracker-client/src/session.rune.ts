import { $derived, $state } from '@re-runes/core/runes';
import { type Resource, resource } from '@re-runes/core/runes/reactivity';
import type { User } from 'tracker-api/client';
import { api, calls } from './api';
import { visitor } from './visitor';

export type Me = { user: User | null };

/** For so long after the answer about who is here, another page does not ask again. */
const KNOWN = 1000;

export class Session {
  /**
   * Who is here. The one `resource` of the app, all the rest is `query`: this answer has to be gone at once, on the
   * screen too, when somebody signs in or out, in this tab, in another one, or while Back kept the page. `clear()` of its
   * group does that, and a query shows its old answer until the new one is there. What a query is better at does not
   * count here: it keeps the answers of two people apart by `scope`, and this is the answer that says who they are.
   *
   * Not the `resource` of `bind(api)`: that one asks again when all is dropped, which happens because of this answer.
   * `cache: false`, or torioki would give the answer from before the `clear()` again.
   */
  me: Resource<Me>;
  /** `null` is nobody, and `undefined` is not known yet, or not any more. */
  user = $derived.by(() => this.me.current?.user);
  id = $derived.by(() => (this.user === undefined ? undefined : (this.user?.id ?? null)));
  #asked = 0;

  constructor() {
    this.me = $state.raw(
      resource(({ signal }) => api.send(calls.account.me.request(), { signal, cache: false }), { name: 'me', groups: [visitor] }),
    );
  }

  /**
   * A call as the one who is here, for the source of a query. Its answer is kept for that person alone. While nobody is
   * here, or that is not known, it is `null`: nothing is asked for, and nothing is shown.
   */
  mine<Call extends object>(call: Call): (Call & { cache: { scope: string } }) | null {
    const { id } = this;
    return id ? { ...call, cache: { scope: id } } : null;
  }

  /**
   * Asks again who is here, behind what is shown: a session can end or change where no tab of the tracker hears of it.
   * For each page that is opened, and with `now` for one that was refused.
   */
  async check({ now = false } = {}) {
    if (!now && Date.now() - this.#asked < KNOWN) return;
    this.#asked = Date.now();
    await this.me.invalidate();
  }

  /** better-auth sets the cookie in its answer, which says who it is. The page of the sign-in then leads on. */
  readonly enter = async (kind: 'sign-in' | 'sign-up', values: Record<string, unknown>) => {
    const { user } = await api.post<{ user: User }>(`/api/auth/${kind}/email`, values, { invalidates: false });
    this.#become({ id: user.id, name: user.name, email: user.email });
  };

  /** The page that is open then leads to the sign-in: see member-page.rune.ts. */
  readonly leave = async () => {
    await api.post('/api/auth/sign-out', {}, { invalidates: false });
    this.#become(null);
  };

  /** Everything of the one before is forgotten, in the other tabs too. Here it is known who comes, so nobody asks. */
  #become(user: User | null) {
    visitor.clear();
    this.me.set({ user });
    this.#asked = Date.now();
  }
}
