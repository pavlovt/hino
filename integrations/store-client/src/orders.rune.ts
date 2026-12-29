import { $state } from '@re-runes/core/runes';
import { resource, type Resource } from '@re-runes/core/runes/reactivity';
import type { ResultOf, VariablesOf } from 'gql.tada';
import { gql } from './client';
import { OrderDetails, Orders as OrdersQuery, type Order } from 'store-documents/orders';
import { orderLists, visitor } from './groups';
import type { Router } from './router.rune';
import type { Session } from './session.rune';

type OrderAnswer = ResultOf<typeof OrderDetails>;

export const orderStates = ['PENDING', 'PAID', 'SHIPPED', 'CANCELLED'] as const satisfies readonly Order['status'][];

/** The states that an address asks for: `?status=PAID&status=SHIPPED`. */
export function chosenStates(url: URL) {
  const asked = url.searchParams.getAll('status');
  return orderStates.filter((state) => asked.includes(state));
}

/** The orders of the account: the list that the address filters, and the one that it names. */
export class Orders {
  router: Router;
  list: Resource<ResultOf<typeof OrdersQuery>>;
  // The third type is what `set(value, { for })` takes: the variables.
  one: Resource<OrderAnswer, OrderAnswer | undefined, VariablesOf<typeof OrderDetails>>;

  constructor(router: Router, session: Session) {
    this.router = $state.raw(router);
    this.list = $state.raw(
      resource(
        () => {
          if (this.router.url.pathname !== '/account') return undefined;
          const status = chosenStates(this.router.url);
          const after = this.router.url.searchParams.get('after');
          return { ...(status.length > 0 && { status }), ...(after && { after }) };
        },
        (variables, { signal }) => gql.send(OrdersQuery, variables, { signal }),
        { keepPrevious: true, name: 'orders', groups: [visitor, orderLists] },
      ),
    );
    this.one = $state.raw(
      resource(
        () => {
          const id = this.router.match('/account/orders/');
          return id === undefined ? undefined : { id };
        },
        (variables, { signal }) => gql.send(OrderDetails, variables, { signal }).catch(session.wasRefused),
        { name: 'order', groups: [visitor] },
      ),
    );
  }
}
