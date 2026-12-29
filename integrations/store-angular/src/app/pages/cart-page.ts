import { Component } from '@angular/core';
import { $derived } from '@re-runes/angular';
import { Refused } from '../components/field';
import { Title } from '../components/title';
import { Waiting } from '../components/waiting';
import { formatOptions } from '../format';
import { applyVoucher, changeCart } from 'store-client/actions';
import { whole } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';

@Component({
  selector: 'app-cart-page',
  imports: [Refused, Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    @if (!cart.current) {
      <app-waiting [on]="cart" />
    } @else {
      <app-title text="Your cart - Hino Store" />
      <h1>Your cart</h1>
      <app-refused [refusal]="form.refusal" />
      @if (lines.length === 0) {
        <p>Your cart is empty.</p>
        <p><a href="/products">Look at the products</a></p>
      } @else {
        @if (hasProblem) {
          <p class="problem">Some lines cannot be ordered as they are. Change the quantity or remove them.</p>
        }
        <form (submit)="change($event)">
          <!-- The first button of a form is the one that the Enter key presses, and it must not be "Remove". -->
          <button class="default-submit" tabindex="-1" aria-hidden="true">Update cart</button>
          <ul class="lines">
            @for (line of lines; track line.id) {
              <li>
                @if (line.__typename === 'ProductLine') {
                  @if (line.variant.product.photo; as photo) {
                    <img class="thumb" [src]="photo.url" [alt]="photo.alt" width="96" height="96" />
                  } @else {
                    <span class="thumb" aria-hidden="true"></span>
                  }
                  <div class="what">
                    <a [href]="'/products/' + line.variant.product.slug">{{ line.variant.product.name }}</a>
                    @if (line.variant.options.length > 0) {
                      <span class="quiet">{{ formatOptions(line.variant.options) }}</span>
                    }
                    <span class="quiet">{{ session.money(line.unitPrice) }} each</span>
                    @if (line.problem === 'SOLD_OUT') {
                      <strong class="problem">Sold out</strong>
                    }
                    @if (line.problem === 'NOT_ENOUGH') {
                      <strong class="problem">Only {{ line.variant.stock }} left</strong>
                    }
                  </div>
                  <label class="quantity">
                    <span>
                      Quantity
                      <span class="unseen">of {{ line.variant.product.name }} {{ formatOptions(line.variant.options) }}</span>
                    </span>
                    <!-- A new field when the store has another quantity: what was typed stays after a refusal. -->
                    @for (quantity of [line.quantity]; track quantity) {
                      <input
                        type="number"
                        [name]="'quantity:' + line.id"
                        min="0"
                        max="999"
                        required
                        [defaultValue]="'' + quantity"
                      />
                    }
                  </label>
                } @else {
                  <div class="what">
                    <strong>Voucher {{ line.code }}</strong>
                    <span class="quiet">{{ line.label }}</span>
                  </div>
                }
                <span class="amount">{{ session.money(line.total) }}</span>
                <button class="plain" name="drop" [value]="line.id" formnovalidate [disabled]="form.pending">
                  Remove
                  <span class="unseen">{{ line.__typename === 'ProductLine' ? line.variant.product.name : 'the voucher' }}</span>
                </button>
              </li>
            }
          </ul>
          @if (products.length > 0) {
            <button class="second" [disabled]="form.pending">Update cart</button>
          }
        </form>

        <form class="inline" (submit)="voucher($event)">
          <label>Voucher code <input name="code" autocomplete="off" required /></label>
          <button class="second" [disabled]="form.pending">Apply</button>
        </form>

        @if (cart.current.cart; as totals) {
          <dl class="totals">
            <dt>Subtotal</dt>
            <dd>{{ session.money(totals.subtotal) }}</dd>
            @if (totals.total !== totals.subtotal) {
              <dt>Voucher</dt>
              <dd>{{ session.money(totals.total - totals.subtotal) }}</dd>
            }
            <dt class="total">Total</dt>
            <dd class="total" id="total">{{ session.money(totals.total) }}</dd>
          </dl>
        }
        @if (products.length > 0) {
          <p><a class="button" href="/checkout">Go to checkout</a></p>
        }
      }
    }
  `,
})
export class CartPage {
  cart = shop.cart;
  session = shop.session;
  form = new Submission();
  formatOptions = formatOptions;
  lines = $derived.by(() => this.cart.current?.cart?.lines ?? []);
  products = $derived(this.lines.filter((line) => line.__typename === 'ProductLine'));
  hasProblem = $derived(this.products.some((line) => line.problem));

  change(event: SubmitEvent | Event) {
    event.preventDefault();
    const { submitter } = event as SubmitEvent;
    const typed = new FormData(event.currentTarget as HTMLFormElement, submitter);
    // The button "Remove" of a line sends its id, and the other quantities are saved with it.
    const drop = typed.get('drop');
    const changes: { lineId: string; quantity: number }[] = [];
    for (const { id: lineId } of this.products) {
      const quantity = lineId === drop ? 0 : whole(String(typed.get(`quantity:${lineId}`) ?? ''));
      if (quantity === undefined) return this.form.refuse('A quantity is a whole number, such as 2');
      changes.push({ lineId, quantity });
    }
    // A voucher has no quantity field.
    if (drop !== null && !changes.some(({ lineId }) => lineId === drop)) changes.push({ lineId: String(drop), quantity: 0 });
    void this.form.run(() => changeCart(changes));
  }

  async voucher(event: Event) {
    event.preventDefault();
    const element = event.currentTarget as HTMLFormElement;
    const code = String(new FormData(element).get('code') ?? '');
    if (await this.form.run(() => applyVoucher(code))) element.reset();
  }
}
