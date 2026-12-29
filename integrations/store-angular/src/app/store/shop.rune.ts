import { $state } from '@re-runes/angular';
import { resource } from '@re-runes/angular/reactivity';
import { gql } from '../client';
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
 * A resource that is made outside a component is followed for ever once it has been read, in Angular: leaving a page
 * does not drop it, so coming back does not ask again, and `clear()` asks for it although nothing shows it. So the
 * queries without variables have a source too, which is empty on other pages. Its change back asks again when the
 * answer is stale.
 */
export class Shop {
  // One part that fails must not take the others with it, so the errors are a part of the answer here.
  home = $state.raw(
    resource(
      () => (this.router.url.pathname === '/' ? {} : undefined),
      (_, { signal }) => gql.send(Home, {}, { signal, partial: true }),
      { staleTime: 60_000, name: 'home', groups: [products] },
    ),
  );
  // What belongs to one visitor has `staleTime` 0: a page that is opened again shows what it had, and asks behind it.
  cart = $state.raw(
    resource(
      () => (this.router.url.pathname === '/cart' ? {} : undefined),
      async (_, { signal }) => {
        const { viewer, cart } = await gql.send(CartDetails, {}, { signal });
        this.session.seen(signal, viewer, cart);
        // Without the viewer: a mutation answers with the cart alone, and is written here.
        return { cart };
      },
      { name: 'cart', groups: [visitor] },
    ),
  );
  checkout = $state.raw(
    resource(
      () => (this.router.url.pathname === '/checkout' ? {} : undefined),
      async (_, { signal }) => {
        const answer = await gql.send(CheckoutDetails, {}, { signal });
        this.session.seen(signal, answer.viewer, answer.cart);
        return answer;
      },
      { name: 'checkout', groups: [visitor] },
    ),
  );
  account = $state.raw(
    resource(
      () => (this.router.url.pathname === '/account' ? {} : undefined),
      async (_, { signal }) => {
        const answer = await gql.send(Account, {}, { signal });
        this.session.seen(signal, answer.viewer);
        return answer;
      },
      { name: 'account', groups: [visitor] },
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
