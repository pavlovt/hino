import { Component, input } from '@angular/core';
import { $derived, $effect } from '@re-runes/angular';
import { Field } from '../components/field';
import { OrderView } from '../components/order-view';
import { Title } from '../components/title';
import { Waiting } from '../components/waiting';
import { cancelOrder, noSession, paymentEnded, payOrder } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';

@Component({
  selector: 'app-order-page',
  imports: [Field, OrderView, Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    <!-- An order that is not there is an error of its field: the page shows it as it shows any other. -->
    <div class="acc">
      @if (order; as order) {
        <app-title text="Your order | Hino Store" />
        <p><a href="/account">Back to your account</a></p>
        <h1>Order {{ order.id.slice(0, 8) }}</h1>
        @if (router.url.searchParams.get('payment') === 'failed' && order.status === 'PENDING' && !form.done) {
          <p class="problem" role="alert">The payment did not go through. The order is kept: you can pay again below.</p>
        }
        @if (form.refusal; as refusal) {
          <p class="problem" role="alert">{{ refusal.message }}</p>
        }
        <app-order-view [order]="order" />
        @if (order.status === 'PENDING') {
          <section aria-labelledby="pay">
            <h2 id="pay">Pay or cancel</h2>
            @if (open) {
              <p role="status">A payment is being processed.</p>
            }
            <div class="actions">
              <form class="fields" (submit)="pay($event)">
                <app-field
                  label="Payment token"
                  name="paymentToken"
                  [required]="true"
                  autocomplete="off"
                  hint="The payment is faked: pays is paid, fails fails later, anything else is refused at once."
                />
                <button [disabled]="form.pending">Pay again</button>
              </form>
              <form (submit)="cancel($event)">
                <button [disabled]="form.pending">Cancel the order</button>
              </form>
            </div>
          </section>
        }
      } @else {
        <app-waiting [on]="answer" />
      }
    </div>
  `,
})
export class OrderPage {
  id = input.required<string>();
  router = shop.router;
  answer = shop.orders.one;
  form = new Submission();
  order = $derived.by(() => this.answer.current?.viewer?.order);
  open = $derived.by(() => this.order?.status === 'PENDING' && this.order.payment?.status === 'OPEN');

  constructor() {
    const isGuest = $derived.by(() => this.answer.current?.viewer === null && !this.answer.loading);
    $effect(() => {
      if (isGuest) noSession(`/account/orders/${this.id()}`);
    });

    // The page asks again until the payment has ended. Not while a request runs: `refetch()` would start it anew, and
    // an API that needs longer than the timer would never be heard.
    $effect(() => {
      if (!this.open || this.answer.loading) return;
      const timer = setTimeout(() => void this.answer.refetch(), 1500);
      return () => clearTimeout(timer);
    });
    // Runs once when `open` turns false, or when the page is left before that: nobody hears of the end then. The
    // router says that the page is left: at the destroy of the component, the next page is already asking, and
    // `invalidate()` would abort its request and send it again.
    $effect(() => {
      if (!this.open) return;
      let told = false;
      const ended = () => {
        if (!told) paymentEnded();
        told = true;
      };
      const forget = shop.router.onLeave(ended);
      return () => {
        forget();
        ended();
      };
    });
  }

  pay(event: Event) {
    event.preventDefault();
    const paymentToken = String(new FormData(event.currentTarget as HTMLFormElement).get('paymentToken') ?? '');
    const id = this.id();
    void this.form.run(() => payOrder({ id, paymentToken }));
  }

  cancel(event: Event) {
    event.preventDefault();
    const id = this.id();
    void this.form.run(() => cancelOrder(id));
  }
}
