import { $state } from '@re-runes/core/runes';
import { resource } from '@re-runes/core/runes/reactivity';
import { gql } from './client';
import { Account } from 'store-documents/account';
import { CartDetails } from 'store-documents/cart';
import { Home } from 'store-documents/catalogue';
import { CheckoutDetails } from 'store-documents/orders';
import { Admin } from './admin.rune';
import { Catalogue, SearchBox } from './catalogue.rune';
import { products, visitor } from './groups';
import { Orders } from './orders.rune';
import { Product } from './product.rune';
import { Router } from './router.rune';
import { Session } from './session.rune';

/**
 * A resource asks only while its page is open: `when` says so for the queries without variables, and in the classes
 * below the source, which is `undefined` on other pages. Without that, a component of React that reads an instance would
 * start every resource in its rune fields, and in Vue and Angular one that has been read once is followed for ever.
 */
export class Shop {
  // One part that fails must not take the others with it, so the errors are a part of the answer here.
  home = $state.raw(
    resource(({ signal }) => gql.send(Home, {}, { signal, partial: true }), {
      when: () => this.router.url.pathname === '/',
      staleTime: 60_000,
      name: 'home',
      groups: [products],
    }),
  );
  // What belongs to one visitor has `staleTime` 0: a page that is opened again shows what it had, and asks behind it.
  cart = $state.raw(
    resource(
      async ({ signal }) => {
        const { viewer, cart } = await gql.send(CartDetails, {}, { signal });
        this.session.seen(signal, viewer, cart);
        // Without the viewer: a mutation answers with the cart alone, and is written here.
        return { cart };
      },
      { when: () => this.router.url.pathname === '/cart', name: 'cart', groups: [visitor] },
    ),
  );
  checkout = $state.raw(
    resource(
      async ({ signal }) => {
        const answer = await gql.send(CheckoutDetails, {}, { signal });
        this.session.seen(signal, answer.viewer, answer.cart);
        return answer;
      },
      { when: () => this.router.url.pathname === '/checkout', name: 'checkout', groups: [visitor] },
    ),
  );
  account = $state.raw(
    resource(
      async ({ signal }) => {
        const answer = await gql.send(Account, {}, { signal });
        this.session.seen(signal, answer.viewer);
        return answer;
      },
      { when: () => this.router.url.pathname === '/account', name: 'account', groups: [visitor] },
    ),
  );

  router: Router;
  session: Session;
  search: SearchBox;
  catalogue: Catalogue;
  product: Product;
  orders: Orders;
  admin: Admin;

  constructor() {
    this.router = $state.raw(new Router());
    this.session = $state.raw(new Session());
    this.search = $state.raw(new SearchBox());
    this.catalogue = $state.raw(new Catalogue(this.router));
    this.product = $state.raw(new Product(this.router, this.session));
    this.orders = $state.raw(new Orders(this.router, this.session));
    this.admin = $state.raw(new Admin(this.router, this.session));
  }
}

export const shop = new Shop();

window.addEventListener('popstate', () => shop.router.sync());
