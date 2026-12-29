import { $state } from '@re-runes/react';
import { resource, type Resource } from '@re-runes/react/reactivity';
import type { ResultOf, VariablesOf } from 'gql.tada';
import { gql } from '../client';
import { OrderDetails, Orders as OrdersQuery, type Order } from 'store-documents/orders';
import { visitor } from './groups';
import type { Router } from './router.rune';

type OrderAnswer = ResultOf<typeof OrderDetails>;

export const orderStates = ['PENDING', 'PAID', 'SHIPPED', 'CANCELLED'] as const satisfies readonly Order['status'][];

/** The orders of the account: the list that the address filters, and the one that it names. */
export class Orders {
  router: Router;
  list: Resource<ResultOf<typeof OrdersQuery>>;
  // The third type is what `set(value, { for })` takes: the variables.
  one: Resource<OrderAnswer, OrderAnswer | undefined, VariablesOf<typeof OrderDetails>>;

  constructor(router: Router) {
    this.router = $state.raw(router);
    this.list = $state.raw(
      resource(
        () => {
          if (this.router.url.pathname !== '/account') return undefined;
          const status = this.chosenStates();
          const after = this.router.url.searchParams.get('after');
          return { ...(status.length > 0 && { status }), ...(after && { after }) };
        },
        (variables, { signal }) => gql.send(OrdersQuery, variables, { signal }),
        { keepPrevious: true, name: 'orders', groups: [visitor] },
      ),
    );
    this.one = $state.raw(
      resource(
        () => {
          const id = this.router.match('/account/orders/');
          return id === undefined ? undefined : { id };
        },
        (variables, { signal }) => gql.send(OrderDetails, variables, { signal }),
        { name: 'order', groups: [visitor] },
      ),
    );
  }

  /** The states that the address asks for: `?status=PAID&status=SHIPPED`. */
  chosenStates() {
    const asked = this.router.url.searchParams.getAll('status');
    return orderStates.filter((state) => asked.includes(state));
  }
}
