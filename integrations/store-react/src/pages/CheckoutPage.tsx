import type { FormEvent } from 'react';
import { $effect, useFactory } from '@re-runes/react';
import { Waiting } from '../components/Waiting';
import { formatOptions } from '../format';
import { issueAt } from 'store-client/client';
import { noSession, placeOrder } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';

const FIELDS = [
  ['name', 'Name', 'shipping name'],
  ['street', 'Street and number', 'shipping address-line1'],
  ['extra', 'Floor or flat (not needed)', 'shipping address-line2'],
  ['postcode', 'Postcode', 'shipping postal-code'],
  ['city', 'City', 'shipping address-level2'],
  ['country', 'Country, two letters such as BG', 'shipping country'],
] as const;

export function CheckoutPage() {
  const { checkout, session } = shop;
  const form = useFactory(() => new Submission());

  // Not from an old answer that is asked for again: the visitor may have signed in meanwhile, in another tab.
  const isGuest = checkout.current?.viewer === null && !checkout.loading;
  $effect(() => {
    if (isGuest) noSession('/checkout');
  });

  if (!checkout.current?.viewer) return <Waiting on={checkout} />;
  const { viewer, cart } = checkout.current;
  const lines = cart?.lines ?? [];
  const products = lines.filter((line) => line.__typename === 'ProductLine');
  const { refusal } = form;
  // The products that the store cannot deliver as they are in the cart.
  const short = products.flatMap((line) => (line.problem ? [line.variant.product.name] : []));

  function order(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = new FormData(event.currentTarget);
    const text = (name: string) => String(typed.get(name) ?? '');
    const input = {
      address: {
        name: text('name'),
        street: text('street'),
        extra: text('extra') || null,
        postcode: text('postcode'),
        city: text('city'),
        country: text('country'),
      },
      expectedTotal: cart?.total ?? 0,
      paymentToken: text('paymentToken'),
      note: text('note') || null,
      keepAddress: typed.has('keepAddress'),
    };
    void form.run(() => placeOrder(input));
  }

  return (
    <>
      <title>Checkout - Hino Store</title>
      <h1>Checkout</h1>
      {refusal && (
        <div className="problem" role="alert">
          {refusal.reason === 'TOTAL_CHANGED' && cart ? (
            <p>
              The total has changed since you saw it. It is now {session.money(cart.total)}. Look at the order and send
              it again.
            </p>
          ) : refusal.reason === 'SOLD_OUT' && short.length > 0 ? (
            <>
              <p>Nothing was ordered. Not available in this quantity: {short.join(', ')}.</p>
              <p>
                <a href="/cart">Change the cart</a>
              </p>
            </>
          ) : (
            <p>{refusal.message}</p>
          )}
        </div>
      )}
      {products.length === 0 ? (
        <>
          <p>Your cart is empty.</p>
          <p>
            <a href="/products">Look at the products</a>
          </p>
        </>
      ) : (
        <>
          <section aria-labelledby="order-title">
            <h2 id="order-title">Your order</h2>
            <ul className="lines">
              {lines.map((line) => (
                <li key={line.id}>
                  {line.__typename === 'ProductLine' ? (
                    <div className="what">
                      <span>
                        {line.quantity} x {line.variant.product.name}
                      </span>
                      {line.variant.options.length > 0 && (
                        <span className="quiet">{formatOptions(line.variant.options)}</span>
                      )}
                      {line.problem === 'SOLD_OUT' && <strong className="problem">Sold out</strong>}
                      {line.problem === 'NOT_ENOUGH' && <strong className="problem">Not that many left</strong>}
                    </div>
                  ) : (
                    <div className="what">
                      <span>
                        Voucher {line.code}: {line.label}
                      </span>
                    </div>
                  )}
                  <span className="amount">{session.money(line.total)}</span>
                </li>
              ))}
            </ul>
            {cart && (
              <dl className="totals">
                <dt>Subtotal</dt>
                <dd>{session.money(cart.subtotal)}</dd>
                <dt className="total">Total</dt>
                <dd className="total" id="total">
                  {session.money(cart.total)}
                </dd>
              </dl>
            )}
            <p>
              <a href="/cart">Change the cart</a>
            </p>
          </section>

          <form className="checkout" onSubmit={order}>
            <fieldset>
              <legend>Address</legend>
              {FIELDS.map(([name, label, autoComplete]) => {
                const problem = issueAt(refusal, `input.address.${name}`);
                const kept = viewer.lastAddress?.[name] ?? (name === 'name' ? viewer.name : '');
                return (
                  <div key={name} style={{ display: 'contents' }}>
                    <label>
                      <span>{label}</span>
                      <input
                        name={name}
                        autoComplete={autoComplete}
                        required={name !== 'extra'}
                        {...(name === 'country' && { minLength: 2, maxLength: 2 })}
                        defaultValue={kept}
                        aria-invalid={problem ? true : undefined}
                        aria-describedby={problem ? `${name}-error` : undefined}
                      />
                    </label>
                    {problem && (
                      <span className="error" id={`${name}-error`}>
                        {problem}
                      </span>
                    )}
                  </div>
                );
              })}
              <label className="check">
                <input type="checkbox" name="keepAddress" defaultChecked />
                <span>Start the next checkout with this address</span>
              </label>
            </fieldset>
            <fieldset>
              <legend>Payment</legend>
              <label>
                <span>Payment token</span>
                <input name="paymentToken" autoComplete="off" required aria-describedby="token-hint" />
              </label>
              <p className="quiet" id="token-hint">
                The payment is faked. <code>pays</code> is paid a moment later, <code>fails</code> starts and then fails,
                and anything else is refused at once.
              </p>
            </fieldset>
            <fieldset>
              <legend>Note</legend>
              <label>
                <span>For the store (not needed)</span>
                <textarea name="note" maxLength={1000} />
              </label>
              {issueAt(refusal, 'input.note') && <span className="error">{issueAt(refusal, 'input.note')}</span>}
            </fieldset>
            <button disabled={form.pending}>Order and pay {cart ? session.money(cart.total) : ''}</button>
          </form>
        </>
      )}
    </>
  );
}
