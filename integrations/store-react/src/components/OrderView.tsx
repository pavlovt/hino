import { formatDateTime, paymentNames, stateNames } from '../format';
import type { Address, Order } from 'store-documents/orders';
import { shop } from '../store/instance.rune';

export function AddressLines({ address }: { address: Address }) {
  return (
    <address>
      <span>{address.name}</span>
      <span>{address.street}</span>
      {address.extra && <span>{address.extra}</span>}
      <span>
        {address.postcode} {address.city}
      </span>
      <span>{address.country}</span>
    </address>
  );
}

export function OrderView({ order }: { order: Order }) {
  const { session } = shop;
  return (
    <>
      <dl className="facts">
        <dt>State</dt>
        <dd>{stateNames[order.status]}</dd>
        <dt>Placed</dt>
        <dd>
          <time dateTime={order.placedAt}>{formatDateTime(order.placedAt)} UTC</time>
        </dd>
        {order.payment && (
          <>
            <dt>Payment</dt>
            <dd>
              {paymentNames[order.payment.status]}, {session.money(order.payment.amount)}
            </dd>
          </>
        )}
        {order.note && (
          <>
            <dt>Note</dt>
            <dd>{order.note}</dd>
          </>
        )}
      </dl>
      <h2>Items</h2>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Quantity</th>
              <th scope="col">Price</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item) => (
              <tr key={item.id}>
                <th scope="row">
                  {item.product ? <a href={`/products/${item.product.slug}`}>{item.name}</a> : <span>{item.name}</span>}
                  {item.options.map((option) => (
                    <small key={option.name}>
                      {option.name}: {option.value}
                    </small>
                  ))}
                </th>
                <td>{item.quantity}</td>
                <td>{session.money(item.unitPrice)}</td>
                <td>{session.money(item.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {order.discount !== 0 && (
              <tr>
                <th scope="row" colSpan={3}>
                  Discount
                </th>
                <td>{session.money(order.discount)}</td>
              </tr>
            )}
            <tr>
              <th scope="row" colSpan={3}>
                Total
              </th>
              <td>{session.money(order.total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <h2>Delivery address</h2>
      <AddressLines address={order.address} />
      <h2>History</h2>
      <ol>
        {order.history.map((event) => (
          <li key={event.at + event.status}>
            {stateNames[event.status]}: {formatDateTime(event.at)} UTC
          </li>
        ))}
      </ol>
    </>
  );
}
