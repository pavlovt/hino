import { $state } from '@re-runes/angular';
import { resource, type Resource } from '@re-runes/angular/reactivity';
import type { ResultOf, VariablesOf } from 'gql.tada';
import { gql } from '../client';
import {
  AdminOrder,
  AdminOrders,
  AdminProduct,
  AdminProducts,
  CategoryChoices,
} from 'store-documents/admin';
import { whole } from './filters';
import { orderLists, products, visitor } from './groups';
import { LiveStock } from './live-stock.rune';
import { chosenStates } from './orders.rune';
import type { Router } from './router.rune';
import type { Session } from './session.rune';

type ProductAnswer = ResultOf<typeof AdminProduct>;
type OrderAnswer = ResultOf<typeof AdminOrder>;

/**
 * What the admin's pages show. The store refuses it to anybody else, and the pages show that. Every resource is in the
 * group `visitor`, so that nothing of it is left after a sign-out. All but the categories have `staleTime` 0: others buy
 * and pay meanwhile.
 */
export class Admin {
  router: Router;
  products: Resource<ResultOf<typeof AdminProducts>>;
  // The third type is what `set(value, { for })` takes: the variables.
  product: Resource<ProductAnswer, ProductAnswer | undefined, VariablesOf<typeof AdminProduct>>;
  /** The categories for the form of a product. No mutation changes them. */
  choices: Resource<ResultOf<typeof CategoryChoices>>;
  orders: Resource<ResultOf<typeof AdminOrders>>;
  order: Resource<OrderAnswer, OrderAnswer | undefined, VariablesOf<typeof AdminOrder>>;
  /** The stock of the product that is open. */
  stock = $state.raw(new LiveStock());

  constructor(router: Router, session: Session) {
    this.router = $state.raw(router);
    this.products = $state.raw(
      resource(
        () => {
          if (this.router.url.pathname !== '/admin') return undefined;
          const { text, maxStock, published } = this.filter();
          const after = this.router.url.searchParams.get('after');
          return {
            ...(text !== '' && { text }),
            ...(maxStock !== undefined && { maxStock }),
            ...(published !== '' && { published: published === 'yes' }),
            ...(after && { after }),
          };
        },
        (variables, { signal }) => gql.send(AdminProducts, variables, { signal }).catch(session.wasRefused),
        { keepPrevious: true, name: 'admin products', groups: [visitor, products] },
      ),
    );
    this.product = $state.raw(
      resource(
        () => {
          const id = this.router.match('/admin/products/');
          return id === undefined || id === 'new' ? undefined : { id };
        },
        (variables, { signal }) => gql.send(AdminProduct, variables, { signal }).catch(session.wasRefused),
        { name: 'admin product', groups: [visitor, products] },
      ),
    );
    this.choices = $state.raw(
      resource(
        // It has no variables. The source keeps the other pages from asking for it.
        () => (this.router.match('/admin/products/') === undefined ? undefined : {}),
        (variables, { signal }) => gql.send(CategoryChoices, variables, { signal }).catch(session.wasRefused),
        { staleTime: 60_000, name: 'category choices', groups: [visitor] },
      ),
    );
    this.orders = $state.raw(
      resource(
        () => {
          if (this.router.url.pathname !== '/admin/orders') return undefined;
          const status = chosenStates(this.router.url);
          const after = this.router.url.searchParams.get('after');
          // Without a choice the query asks for the orders that are to be shipped.
          return { ...(status.length > 0 && { status }), ...(after && { after }) };
        },
        (variables, { signal }) => gql.send(AdminOrders, variables, { signal }).catch(session.wasRefused),
        { keepPrevious: true, name: 'admin orders', groups: [visitor, orderLists] },
      ),
    );
    this.order = $state.raw(
      resource(
        () => {
          const id = this.router.match('/admin/orders/');
          return id === undefined ? undefined : { id };
        },
        (variables, { signal }) => gql.send(AdminOrder, variables, { signal }).catch(session.wasRefused),
        { name: 'admin order', groups: [visitor] },
      ),
    );
  }

  /** What the address says of the products: `?text=lamp&maxStock=5&published=no`. What cannot be used is left out. */
  filter() {
    const params = this.router.url.searchParams;
    const published = params.get('published');
    return {
      text: params.get('text')?.trim() ?? '',
      maxStock: whole(params.get('maxStock') ?? ''),
      published: published === 'yes' || published === 'no' ? published : ('' as const),
    };
  }
}
