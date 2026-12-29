import { $effect } from '@re-runes/react';
import { AddressLines } from '../components/OrderView';
import { Waiting } from '../components/Waiting';
import { formatDateTime, stateNames } from '../format';
import { noSession } from '../store/actions';
import { orderStates } from '../store/orders.rune';
import { withParams } from '../store/filters';
import { shop } from '../store/instance.rune';

export function AccountPage() {
  const { account, router, session } = shop;
  const orders = shop.orders.list;
  const chosen = shop.orders.chosenStates();

  const isGuest = account.current?.viewer === null && !account.loading;
  $effect(() => {
    if (!isGuest) return;
    const { router } = shop;
    noSession(router.url.pathname + router.url.search);
  });

  const viewer = account.current?.viewer;
  const list = orders.current?.viewer?.orders;
  return (
    <div className="acc">
      <title>Your account | Hino Store</title>
      <h1>Your account</h1>
      {viewer ? (
        <>
          <p>
            Signed in as <strong>{viewer.name}</strong> ({viewer.email}).
          </p>
          <h2>Kept address</h2>
          {viewer.lastAddress ? (
            <AddressLines address={viewer.lastAddress} />
          ) : (
            <p>No address is kept yet. The checkout can keep one.</p>
          )}
        </>
      ) : (
        <Waiting on={account} />
      )}
      <h2>Orders</h2>
      <form className="filters" method="get">
        {/* New boxes for a new address, so that they show what it says. */}
        <fieldset key={router.url.search}>
          <legend>State of the order</legend>
          {orderStates.map((status) => (
            <label key={status} className="check">
              <input type="checkbox" name="status" value={status} defaultChecked={chosen.includes(status)} />{' '}
              {stateNames[status]}
            </label>
          ))}
        </fieldset>
        <button>Filter</button>
      </form>
      {!list ? (
        <Waiting on={orders} />
      ) : list.items.length === 0 ? (
        <p>No orders to show.</p>
      ) : (
        <>
          <p className="quiet">Orders found: {list.total}</p>
          <div className="scroll" aria-busy={orders.loading}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Items</th>
                  <th scope="col">State</th>
                  <th scope="col">Total</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((order) => (
                  <tr key={order.id}>
                    <th scope="row">
                      <a href={`/account/orders/${order.id}`}>
                        Order {order.id.slice(0, 8)} of {formatDateTime(order.placedAt)}
                      </a>
                    </th>
                    <td>{order.items.map((item) => `${item.quantity} x ${item.name}`).join(', ')}</td>
                    <td>{stateNames[order.status]}</td>
                    <td>{session.money(order.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {list?.next && (
        <p>
          <a href={withParams(router.url, { after: list.next })}>More</a>
        </p>
      )}
    </div>
  );
}
