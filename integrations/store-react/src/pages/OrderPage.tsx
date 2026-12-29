import type { FormEvent } from 'react';
import { $effect, useFactory } from '@re-runes/react';
import { Field } from '../components/Field';
import { OrderView } from '../components/OrderView';
import { Waiting } from '../components/Waiting';
import { cancelOrder, noSession, paymentEnded, payOrder } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';

export function OrderPage({ id }: { id: string }) {
  const { orders, router } = shop;
  const answer = orders.one;
  const form = useFactory(() => new Submission());

  const order = answer.current?.viewer?.order;
  const isGuest = answer.current?.viewer === null && !answer.loading;
  $effect(() => {
    if (isGuest) noSession(`/account/orders/${id}`);
  });

  // The page asks again until the payment has ended. Not while a request runs: `refetch()` would start it anew, and an
  // API that needs longer than the timer would never be heard.
  const open = order?.status === 'PENDING' && order.payment?.status === 'OPEN';
  $effect(() => {
    const { one } = shop.orders;
    if (!open || one.loading) return;
    const timer = setTimeout(() => void one.refetch(), 1500);
    return () => clearTimeout(timer);
  });
  // Runs when `open` turns false, and when the page is left before that: nobody hears of the end then.
  $effect(() => (open ? paymentEnded : undefined));

  // An order that is not there is an error of its field: the page shows it as it shows any other.
  if (!order) return <div className="acc"><Waiting on={answer} /></div>;

  function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const paymentToken = String(new FormData(event.currentTarget).get('paymentToken') ?? '');
    void form.run(() => payOrder({ id, paymentToken }));
  }

  return (
    <div className="acc">
      <title>Your order | Hino Store</title>
      <p>
        <a href="/account">Back to your account</a>
      </p>
      <h1>Order {order.id.slice(0, 8)}</h1>
      {router.url.searchParams.get('payment') === 'failed' && order.status === 'PENDING' && !form.done && (
        <p className="problem" role="alert">
          The payment did not go through. The order is kept: you can pay again below.
        </p>
      )}
      {form.refusal && (
        <p className="problem" role="alert">
          {form.refusal.message}
        </p>
      )}
      <OrderView order={order} />
      {order.status === 'PENDING' && (
        <section aria-labelledby="pay">
          <h2 id="pay">Pay or cancel</h2>
          {open && <p role="status">A payment is being processed.</p>}
          <div className="actions">
            <form className="fields" onSubmit={pay}>
              <Field
                label="Payment token"
                name="paymentToken"
                required
                autoComplete="off"
                hint="The payment is faked: pays is paid, fails fails later, anything else is refused at once."
              />
              <button disabled={form.pending}>Pay again</button>
            </form>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void form.run(() => cancelOrder(id));
              }}
            >
              <button disabled={form.pending}>Cancel the order</button>
            </form>
          </div>
        </section>
      )}
    </div>
  );
}
