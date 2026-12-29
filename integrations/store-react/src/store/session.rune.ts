import { $derived, $state } from '@re-runes/react';
import { resource, type Resource } from '@re-runes/react/reactivity';
import type { ResultOf } from 'gql.tada';
import { gql } from '../client';
import { Layout } from 'store-documents/catalogue';

export type LayoutAnswer = ResultOf<typeof Layout>;

/** The header of every page: who is signed in, the number of things in the cart, the categories. */
export class Session {
  // The header is always on the screen, so nothing asks again by itself: each mutation says what it changed.
  layout: Resource<LayoutAnswer>;
  viewer = $derived.by(() => this.layout.current?.viewer);
  cartCount = $derived.by(() => this.layout.current?.cart?.itemCount ?? 0);

  constructor() {
    this.layout = $state.raw(
      resource(({ signal }) => gql.send(Layout, {}, { signal }), { staleTime: Infinity, name: 'layout' }),
    );
  }

  /** Writes a part of the header's answer. Without an answer there is nothing to write into: it is asked for again. */
  change(part: Partial<LayoutAnswer>) {
    const { current } = this.layout;
    if (current) this.layout.set({ ...current, ...part });
    else void this.layout.invalidate();
  }

  /** An amount of the store is whole cents: 1290 is €12.90. Empty until the header's answer says the currency. */
  money(cents: number) {
    const currency = this.layout.current?.currency;
    return currency ? new Intl.NumberFormat('en', { style: 'currency', currency }).format(cents / 100) : '';
  }
}
