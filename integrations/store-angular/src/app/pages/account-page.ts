import { Component } from '@angular/core';
import { $derived, $effect } from '@re-runes/angular';
import { AddressLines } from '../components/order-view';
import { StateFilter } from '../components/state-filter';
import { Title } from '../components/title';
import { Waiting } from '../components/waiting';
import { formatDateTime, stateNames } from '../format';
import { noSession } from 'store-client/actions';
import { withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { chosenStates } from 'store-client/orders.rune';

@Component({
  selector: 'app-account-page',
  imports: [AddressLines, StateFilter, Title, Waiting],
  host: { style: 'display: contents' },
  template: `
    <div class="acc">
      <app-title text="Your account | Hino Store" />
      <h1>Your account</h1>
      @if (account.current?.viewer; as viewer) {
        <p>Signed in as <strong>{{ viewer.name }}</strong> ({{ viewer.email }}).</p>
        <h2>Kept address</h2>
        @if (viewer.lastAddress; as address) {
          <app-address-lines [address]="address" />
        } @else {
          <p>No address is kept yet. The checkout can keep one.</p>
        }
      } @else {
        <app-waiting [on]="account" />
      }
      <h2>Orders</h2>
      <app-state-filter [chosen]="chosen" />
      @if (!list) {
        <app-waiting [on]="orders" />
      } @else if (list.items.length === 0) {
        <p>No orders to show.</p>
      } @else {
        <p class="quiet">Orders found: {{ list.total }}</p>
        <div class="scroll" [attr.aria-busy]="orders.loading">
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
              @for (order of list.items; track order.id) {
                <tr>
                  <th scope="row">
                    <a [href]="'/account/orders/' + order.id">
                      Order {{ order.id.slice(0, 8) }} of {{ formatDateTime(order.placedAt) }}
                    </a>
                  </th>
                  <td>{{ itemsOf(order) }}</td>
                  <td>{{ stateNames[order.status] }}</td>
                  <td>{{ session.money(order.total) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      @if (list?.next) {
        <p><a [href]="more">More</a></p>
      }
    </div>
  `,
})
export class AccountPage {
  account = shop.account;
  orders = shop.orders.list;
  router = shop.router;
  session = shop.session;
  stateNames = stateNames;
  formatDateTime = formatDateTime;
  chosen = $derived.by(() => chosenStates(this.router.url));
  list = $derived.by(() => this.orders.current?.viewer?.orders);

  constructor() {
    const isGuest = $derived.by(() => this.account.current?.viewer === null && !this.account.loading);
    $effect(() => {
      if (!isGuest) return;
      noSession(shop.router.url.pathname + shop.router.url.search);
    });
  }

  get more() {
    return this.router.url.pathname + withParams(this.router.url, { after: this.list!.next! });
  }

  itemsOf(order: { items: readonly { quantity: number; name: string }[] }) {
    return order.items.map((item) => `${item.quantity} x ${item.name}`).join(', ');
  }
}
