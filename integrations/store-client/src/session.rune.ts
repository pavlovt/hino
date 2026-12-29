import { $derived, $state } from '@re-runes/core/runes';
import { resource, type Resource } from '@re-runes/core/runes/reactivity';
import type { ResultOf } from 'gql.tada';
import { gql, refused } from './client';
import { Layout } from 'store-documents/catalogue';
import type { ViewerAnswer } from 'store-documents/viewer';
import { visitor } from './groups';

export type LayoutAnswer = ResultOf<typeof Layout>;

/** Also not the same when the role is another one: who is no admin any more keeps nothing of it. */
const isSame = (one: ViewerAnswer | null, other: ViewerAnswer | null) =>
  one?.id === other?.id && one?.role === other?.role;

/** The header of every page: who is signed in, the number of things in the cart, the categories. */
export class Session {
  // The header is always on the screen, so nothing asks again by itself: each mutation says what it changed.
  layout: Resource<LayoutAnswer>;
  viewer = $derived.by(() => this.layout.current?.viewer);
  cartCount = $derived.by(() => this.layout.current?.cart?.itemCount ?? 0);

  constructor() {
    this.layout = $state.raw(
      resource(
        async ({ signal }) => {
          const answer = await gql.send(Layout, {}, { signal });
          const { current } = this.layout;
          if (!signal.aborted && current && !isSame(current.viewer, answer.viewer)) this.#next(answer);
          return answer;
        },
        { staleTime: Infinity, name: 'layout', groups: [visitor] },
      ),
    );
  }

  /**
   * What belongs to the last visitor goes, in the other tabs too, and an answer to them that is still under way comes too
   * late. The header is written after that, and asks for nothing.
   */
  #next(header: LayoutAnswer | undefined) {
    visitor.clear();
    if (header) this.layout.set(header);
  }

  /** Somebody else is at the shop now. */
  enters(viewer: LayoutAnswer['viewer'], cart: LayoutAnswer['cart']) {
    const { current } = this.layout;
    // Without an answer there is nothing to write into: `clear()` asks for it.
    this.#next(current && { ...current, viewer, cart });
  }

  /**
   * Who a query says is here, and what it says of the cart. A session can end or change where no tab of the shop hears of
   * it, and another tab may have changed the cart, and the header asks for nothing by itself. The query of a visitor calls
   * it before it gives its answer. If the visitor is another one, `clear()` drops that answer as well, and the page asks
   * once more: the header has the new name by then, so the second answer agrees with it.
   */
  seen(signal: AbortSignal, viewer: ViewerAnswer | null, cart?: LayoutAnswer['cart']) {
    const { current } = this.layout;
    // Without a header there is nothing to compare with. A request that was dropped may be of the last visitor.
    if (signal.aborted || !current) return;
    if (!isSame(current.viewer, viewer)) {
      this.enters(viewer, cart ?? null);
      // The number of things in the cart is not known.
      if (cart === undefined) void this.layout.invalidate();
    } else if (cart !== undefined && cart?.itemCount !== current.cart?.itemCount) {
      this.layout.update((header) => ({ ...header, cart }));
    }
  }

  /**
   * For the query of a page that is one visitor's, and was refused. That can be because it is another visitor by now, and
   * a refusal does not say who: the header asks.
   */
  readonly wasRefused = (thrown: unknown): never => {
    const status = refused(thrown)?.status;
    if (this.viewer && (status === 403 || status === 404)) void this.layout.invalidate();
    throw thrown;
  };

  /** Writes the cart into the header's answer. Without an answer there is nothing to write into: it is asked for again. */
  cartIs(cart: LayoutAnswer['cart']) {
    const { current } = this.layout;
    if (current) this.layout.set({ ...current, cart });
    else void this.layout.invalidate();
  }

  /** An amount of the store is whole cents: 1290 is €12.90. Empty until the header's answer says the currency. */
  money(cents: number) {
    const currency = this.layout.current?.currency;
    return currency ? new Intl.NumberFormat('en', { style: 'currency', currency }).format(cents / 100) : '';
  }
}
