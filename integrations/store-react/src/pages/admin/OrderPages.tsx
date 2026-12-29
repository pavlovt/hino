import { useFactory } from '@re-runes/react';
import { OrderView } from '../../components/OrderView';
import { StateFilter } from '../../components/StateFilter';
import { NotFound } from '../../components/Waiting';
import { formatDateTime, stateNames } from '../../format';
import { shipOrder } from 'store-client/admin-actions';
import { withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { chosenStates } from 'store-client/orders.rune';
import { Submission } from 'store-client/submission.rune';
import { AdminPage, Refused } from './AdminPage';

/** `/admin/orders`: without a choice, those that are to be shipped. */
export function AdminOrdersPage() {
  const { admin, router, session } = shop;
  const answer = admin.orders.current?.admin;
  const list = answer?.orders;
  const chosen = chosenStates(router.url);
  return (
    <AdminPage on={admin.orders}>
      <title>Orders | Admin | Hino Store</title>
      <h1>Orders</h1>
      <p>
        <a href="/admin/orders?status=PENDING">Waiting for payment: {answer?.unpaid?.total ?? 0}</a>
        {' | '}
        <a href="/admin/orders?status=PAID">To be shipped: {answer?.toShip?.total ?? 0}</a>
      </p>
      <StateFilter chosen={chosen.length > 0 ? chosen : ['PAID']} />
      {list && list.items.length > 0 ? (
        <div className="scroll" aria-busy={admin.orders.loading}>
          <table>
            <thead>
              <tr>
                <th scope="col">Order</th>
                <th scope="col">Customer</th>
                <th scope="col">State</th>
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((order) => (
                <tr key={order.id}>
                  <th scope="row">
                    <a href={`/admin/orders/${order.id}`}>
                      Order {order.id.slice(0, 8)} of {formatDateTime(order.placedAt)}
                    </a>
                  </th>
                  <td>{order.customer.name}</td>
                  <td>{stateNames[order.status]}</td>
                  <td>{session.money(order.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No orders to show.</p>
      )}
      {list?.next && (
        <p>
          <a href={withParams(router.url, { after: list.next })}>More</a>
        </p>
      )}
    </AdminPage>
  );
}

/** `/admin/orders/:id` */
export function AdminOrderPage({ id }: { id: string }) {
  const { admin } = shop;
  const form = useFactory(() => new Submission());
  const order = admin.order.current?.admin?.order;
  return (
    <AdminPage on={admin.order}>
      {order ? (
        <>
          <title>Order | Admin | Hino Store</title>
          <p>
            <a href="/admin/orders">Back to the orders</a>
          </p>
          <h1>Order {order.id.slice(0, 8)}</h1>
          {form.done && (
            <p className="done" role="status">
              The order was shipped.
            </p>
          )}
          <Refused refusal={form.refusal} />
          <p>
            Customer: <strong>{order.customer.name}</strong> ({order.customer.email})
          </p>
          {order.status === 'PAID' && (
            <p>
              <button disabled={form.pending} onClick={() => void form.run(() => shipOrder(id))}>
                Ship the order
              </button>
            </p>
          )}
          <OrderView order={order} />
        </>
      ) : (
        <NotFound message="No such order" />
      )}
    </AdminPage>
  );
}
