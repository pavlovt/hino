import { Component } from '@angular/core';
import { $derived, $effect } from '@re-runes/angular';
import { Title } from '../components/title';
import { Waiting } from '../components/waiting';
import { issueAt } from 'store-client/client';
import { formatOptions } from '../format';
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

@Component({
  selector: 'app-checkout-page',
  imports: [Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    @if (checkout.current?.viewer; as viewer) {
      <app-title text="Checkout - Hino Store" />
      <h1>Checkout</h1>
      @if (form.refusal; as refusal) {
        <div class="problem" role="alert">
          @if (refusal.reason === 'TOTAL_CHANGED' && cart) {
            <p>
              The total has changed since you saw it. It is now {{ session.money(cart.total) }}. Look at the order and send
              it again.
            </p>
          } @else if (refusal.reason === 'SOLD_OUT' && short.length > 0) {
            <p>Nothing was ordered. Not available in this quantity: {{ short.join(', ') }}.</p>
            <p><a href="/cart">Change the cart</a></p>
          } @else {
            <p>{{ refusal.message }}</p>
          }
        </div>
      }
      @if (products.length === 0) {
        <p>Your cart is empty.</p>
        <p><a href="/products">Look at the products</a></p>
      } @else {
        <section aria-labelledby="order-title">
          <h2 id="order-title">Your order</h2>
          <ul class="lines">
            @for (line of lines; track line.id) {
              <li>
                @if (line.__typename === 'ProductLine') {
                  <div class="what">
                    <span>{{ line.quantity }} x {{ line.variant.product.name }}</span>
                    @if (line.variant.options.length > 0) {
                      <span class="quiet">{{ formatOptions(line.variant.options) }}</span>
                    }
                    @if (line.problem === 'SOLD_OUT') {
                      <strong class="problem">Sold out</strong>
                    }
                    @if (line.problem === 'NOT_ENOUGH') {
                      <strong class="problem">Not that many left</strong>
                    }
                  </div>
                } @else {
                  <div class="what">
                    <span>Voucher {{ line.code }}: {{ line.label }}</span>
                  </div>
                }
                <span class="amount">{{ session.money(line.total) }}</span>
              </li>
            }
          </ul>
          @if (cart) {
            <dl class="totals">
              <dt>Subtotal</dt>
              <dd>{{ session.money(cart.subtotal) }}</dd>
              <dt class="total">Total</dt>
              <dd class="total" id="total">{{ session.money(cart.total) }}</dd>
            </dl>
          }
          <p><a href="/cart">Change the cart</a></p>
        </section>

        <form class="checkout" (submit)="order($event)">
          <fieldset>
            <legend>Address</legend>
            @for (field of fields; track field[0]) {
              <div style="display: contents">
                <label>
                  <span>{{ field[1] }}</span>
                  <input
                    [name]="field[0]"
                    [attr.autocomplete]="field[2]"
                    [required]="field[0] !== 'extra'"
                    [attr.minlength]="field[0] === 'country' ? 2 : null"
                    [attr.maxlength]="field[0] === 'country' ? 2 : null"
                    [defaultValue]="viewer.lastAddress?.[field[0]] ?? (field[0] === 'name' ? viewer.name : '')"
                    [attr.aria-invalid]="addressProblem(field[0]) ? true : null"
                    [attr.aria-describedby]="addressProblem(field[0]) ? field[0] + '-error' : null"
                  />
                </label>
                @if (addressProblem(field[0])) {
                  <span class="error" [id]="field[0] + '-error'">{{ addressProblem(field[0]) }}</span>
                }
              </div>
            }
            <label class="check">
              <input type="checkbox" name="keepAddress" checked />
              <span>Start the next checkout with this address</span>
            </label>
          </fieldset>
          <fieldset>
            <legend>Payment</legend>
            <label>
              <span>Payment token</span>
              <input name="paymentToken" autocomplete="off" required aria-describedby="token-hint" />
            </label>
            <p class="quiet" id="token-hint">
              The payment is faked. <code>pays</code> is paid a moment later, <code>fails</code> starts and then fails, and
              anything else is refused at once.
            </p>
          </fieldset>
          <fieldset>
            <legend>Note</legend>
            <label>
              <span>For the store (not needed)</span>
              <textarea name="note" maxlength="1000"></textarea>
            </label>
            @if (noteProblem) {
              <span class="error">{{ noteProblem }}</span>
            }
          </fieldset>
          <button [disabled]="form.pending">Order and pay {{ cart ? session.money(cart.total) : '' }}</button>
        </form>
      }
    } @else {
      <app-waiting [on]="checkout" />
    }
  `,
})
export class CheckoutPage {
  checkout = shop.checkout;
  session = shop.session;
  form = new Submission();
  fields = FIELDS;
  formatOptions = formatOptions;
  cart = $derived.by(() => this.checkout.current?.cart);
  lines = $derived.by(() => this.cart?.lines ?? []);
  products = $derived(this.lines.filter((line) => line.__typename === 'ProductLine'));
  /** The products that the store cannot deliver as they are in the cart. */
  short = $derived(this.products.flatMap((line) => (line.problem ? [line.variant.product.name] : [])));

  constructor() {
    // Not from an old answer that is asked for again: the visitor may have signed in meanwhile, in another tab.
    const isGuest = $derived.by(() => this.checkout.current?.viewer === null && !this.checkout.loading);
    $effect(() => {
      if (isGuest) noSession('/checkout');
    });
  }

  addressProblem(name: string) {
    return issueAt(this.form.refusal, `input.address.${name}`);
  }

  get noteProblem() {
    return issueAt(this.form.refusal, 'input.note');
  }

  order(event: Event) {
    event.preventDefault();
    const typed = new FormData(event.currentTarget as HTMLFormElement);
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
      expectedTotal: this.cart?.total ?? 0,
      paymentToken: text('paymentToken'),
      note: text('note') || null,
      keepAddress: typed.has('keepAddress'),
    };
    void this.form.run(() => placeOrder(input));
  }
}
