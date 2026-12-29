import { resource, type Resource } from '@re-runes/vue/reactivity';
import type { ResultOf } from 'gql.tada';
import { Account } from 'store-documents/account';
import { CartDetails } from 'store-documents/cart';
import { Home } from 'store-documents/catalogue';
import { CheckoutDetails } from 'store-documents/orders';
import { gql } from '../client';
import { Admin } from './admin.rune';
import { Catalogue, SearchBox } from './catalogue.rune';
import { products, visitor } from './groups';
import { Orders } from './orders.rune';
import { Product } from './product.rune';
import { Router } from './router.rune';
import { Session } from './session.rune';

/** The source of a query without variables: it has one key, which `set(value, { for: HERE })` writes. */
export const HERE: Record<string, never> = {};

type Page<T> = Resource<T, T | undefined, typeof HERE>;
type HomeAnswer = Awaited<ReturnType<typeof readHome>>;

// One part that fails must not take the others with it, so the errors are a part of the answer here.
const readHome = (signal: AbortSignal) => gql.send(Home, {}, { signal, partial: true });

/**
 * A resource of this module is never stopped in Vue: once a page has read it, it stays followed. So each has a source
 * that is there only on its page. Without it a `clear()` or an `invalidate()` would ask for a page that is not open.
 */
export class Shop {
  router = new Router();
  session = new Session();
  search = new SearchBox();
  catalogue = new Catalogue(this.router);
  product = new Product(this.router, this.session);
  orders = new Orders(this.router, this.session);
  admin = new Admin(this.router, this.session);

  home: Page<HomeAnswer> = resource(this.#on('/'), (_, { signal }) => readHome(signal), {
    staleTime: 60_000,
    name: 'home',
    groups: [products],
  });
  // What belongs to one visitor has `staleTime` 0: a page that is opened again shows what it had, and asks behind it.
  cart: Page<{ cart: ResultOf<typeof CartDetails>['cart'] }> = resource(
    this.#on('/cart'),
    async (_, { signal }) => {
      const { viewer, cart } = await gql.send(CartDetails, {}, { signal });
      this.session.seen(signal, viewer, cart);
      // Without the viewer: a mutation answers with the cart alone, and is written here.
      return { cart };
    },
    { name: 'cart', groups: [visitor] },
  );
  checkout: Page<ResultOf<typeof CheckoutDetails>> = resource(
    this.#on('/checkout'),
    async (_, { signal }) => {
      const answer = await gql.send(CheckoutDetails, {}, { signal });
      this.session.seen(signal, answer.viewer, answer.cart);
      return answer;
    },
    { name: 'checkout', groups: [visitor] },
  );
  account: Page<ResultOf<typeof Account>> = resource(
    this.#on('/account'),
    async (_, { signal }) => {
      const answer = await gql.send(Account, {}, { signal });
      this.session.seen(signal, answer.viewer);
      return answer;
    },
    { name: 'account', groups: [visitor] },
  );

  #on(path: string) {
    return () => (this.router.url.pathname === path ? HERE : undefined);
  }
}
