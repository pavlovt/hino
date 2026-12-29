import type { FormEvent } from 'react';
import { useFactory } from '@re-runes/react';
import { Refused } from '../components/Field';
import { Waiting } from '../components/Waiting';
import { formatOptions } from '../format';
import { applyVoucher, changeCart } from 'store-client/actions';
import { whole } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';

export function CartPage() {
  const { cart, session } = shop;
  const form = useFactory(() => new Submission());

  if (!cart.current) return <Waiting on={cart} />;
  const lines = cart.current.cart?.lines ?? [];
  const products = lines.filter((line) => line.__typename === 'ProductLine');

  function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { submitter } = event.nativeEvent as SubmitEvent;
    const typed = new FormData(event.currentTarget, submitter);
    // The button "Remove" of a line sends its id, and the other quantities are saved with it.
    const drop = typed.get('drop');
    const changes: { lineId: string; quantity: number }[] = [];
    for (const { id: lineId } of products) {
      const quantity = lineId === drop ? 0 : whole(String(typed.get(`quantity:${lineId}`) ?? ''));
      if (quantity === undefined) return form.refuse('A quantity is a whole number, such as 2');
      changes.push({ lineId, quantity });
    }
    // A voucher has no quantity field.
    if (drop !== null && !changes.some(({ lineId }) => lineId === drop)) changes.push({ lineId: String(drop), quantity: 0 });
    void form.run(() => changeCart(changes));
  }

  async function voucher(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const code = String(new FormData(element).get('code') ?? '');
    if (await form.run(() => applyVoucher(code))) element.reset();
  }

  return (
    <>
      <title>Your cart - Hino Store</title>
      <h1>Your cart</h1>
      <Refused refusal={form.refusal} />
      {lines.length === 0 ? (
        <>
          <p>Your cart is empty.</p>
          <p>
            <a href="/products">Look at the products</a>
          </p>
        </>
      ) : (
        <>
          {products.some((line) => line.problem) && (
            <p className="problem">
              Some lines cannot be ordered as they are. Change the quantity or remove them.
            </p>
          )}
          <form onSubmit={change}>
            {/* The first button of a form is the one that the Enter key presses, and it must not be "Remove". */}
            <button className="default-submit" tabIndex={-1} aria-hidden="true">
              Update cart
            </button>
            <ul className="lines">
              {lines.map((line) => (
                <li key={line.id}>
                  {line.__typename === 'ProductLine' ? (
                    <>
                      {line.variant.product.photo ? (
                        <img
                          className="thumb"
                          src={line.variant.product.photo.url}
                          alt={line.variant.product.photo.alt}
                          width={96}
                          height={96}
                        />
                      ) : (
                        <span className="thumb" aria-hidden="true" />
                      )}
                      <div className="what">
                        <a href={`/products/${line.variant.product.slug}`}>{line.variant.product.name}</a>
                        {line.variant.options.length > 0 && (
                          <span className="quiet">{formatOptions(line.variant.options)}</span>
                        )}
                        <span className="quiet">{session.money(line.unitPrice)} each</span>
                        {line.problem === 'SOLD_OUT' && <strong className="problem">Sold out</strong>}
                        {line.problem === 'NOT_ENOUGH' && (
                          <strong className="problem">Only {line.variant.stock} left</strong>
                        )}
                      </div>
                      <label className="quantity">
                        <span>
                          Quantity{' '}
                          <span className="unseen">
                            of {line.variant.product.name} {formatOptions(line.variant.options)}
                          </span>
                        </span>
                        {/* A new field when the store has another quantity: what was typed stays after a refusal. */}
                        <input
                          key={line.quantity}
                          type="number"
                          name={`quantity:${line.id}`}
                          min={0}
                          max={999}
                          required
                          defaultValue={line.quantity}
                        />
                      </label>
                    </>
                  ) : (
                    <div className="what">
                      <strong>Voucher {line.code}</strong>
                      <span className="quiet">{line.label}</span>
                    </div>
                  )}
                  <span className="amount">{session.money(line.total)}</span>
                  <button className="plain" name="drop" value={line.id} formNoValidate disabled={form.pending}>
                    Remove{' '}
                    <span className="unseen">
                      {line.__typename === 'ProductLine' ? line.variant.product.name : 'the voucher'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {products.length > 0 && (
              <button className="second" disabled={form.pending}>
                Update cart
              </button>
            )}
          </form>

          <form className="inline" onSubmit={(event) => void voucher(event)}>
            <label>
              Voucher code
              <input name="code" autoComplete="off" required />
            </label>
            <button className="second" disabled={form.pending}>
              Apply
            </button>
          </form>

          {cart.current.cart && <Totals cart={cart.current.cart} />}
          {products.length > 0 && (
            <p>
              <a className="button" href="/checkout">
                Go to checkout
              </a>
            </p>
          )}
        </>
      )}
    </>
  );
}

function Totals({ cart }: { cart: { subtotal: number; total: number } }) {
  const { session } = shop;
  return (
    <dl className="totals">
      <dt>Subtotal</dt>
      <dd>{session.money(cart.subtotal)}</dd>
      {cart.total !== cart.subtotal && (
        <>
          <dt>Voucher</dt>
          <dd>{session.money(cart.total - cart.subtotal)}</dd>
        </>
      )}
      <dt className="total">Total</dt>
      <dd className="total" id="total">
        {session.money(cart.total)}
      </dd>
    </dl>
  );
}
