import { Component, input } from '@angular/core';
import { $derived } from '@re-runes/angular';
import { OrderView } from '../../components/order-view';
import { StateFilter } from '../../components/state-filter';
import { Title } from '../../components/title';
import { NotFound } from '../../components/waiting';
import { formatDateTime, stateNames } from '../../format';
import { shipOrder } from 'store-client/admin-actions';
import { withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { chosenStates } from 'store-client/orders.rune';
import { Submission } from 'store-client/submission.rune';
import { AdminPage, AdminRefused } from './admin-page';

/** `/admin/orders`: without a choice, those that are to be shipped. */
@Component({
  selector: 'app-admin-orders-page',
  imports: [AdminPage, StateFilter, Title],
  host: { style: 'display: contents' },
  template: `
    <app-admin-page [on]="orders">
      <ng-template>
        <app-title text="Orders | Admin | Hino Store" />
        <h1>Orders</h1>
        <p>
          <a href="/admin/orders?status=PENDING">Waiting for payment: {{ answer?.unpaid?.total ?? 0 }}</a>
          |
          <a href="/admin/orders?status=PAID">To be shipped: {{ answer?.toShip?.total ?? 0 }}</a>
        </p>
        <app-state-filter [chosen]="chosen" />
        @if (answer?.orders?.items?.length) {
          <div class="scroll" [attr.aria-busy]="orders.loading">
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
                @for (order of answer!.orders!.items; track order.id) {
                  <tr>
                    <th scope="row">
                      <a [href]="'/admin/orders/' + order.id">
                        Order {{ order.id.slice(0, 8) }} of {{ formatDateTime(order.placedAt) }}
                      </a>
                    </th>
                    <td>{{ order.customer.name }}</td>
                    <td>{{ stateNames[order.status] }}</td>
                    <td>{{ session.money(order.total) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p>No orders to show.</p>
        }
        @if (answer?.orders?.next) {
          <p><a [href]="more">More</a></p>
        }
      </ng-template>
    </app-admin-page>
  `,
})
export class AdminOrdersPage {
  orders = shop.admin.orders;
  session = shop.session;
  stateNames = stateNames;
  formatDateTime = formatDateTime;
  answer = $derived.by(() => this.orders.current?.admin);
  chosen = $derived.by(() => {
    const chosen = chosenStates(shop.router.url);
    return chosen.length > 0 ? chosen : ['PAID'];
  });

  get more() {
    return shop.router.url.pathname + withParams(shop.router.url, { after: this.answer!.orders!.next! });
  }
}

/** `/admin/orders/:id` */
@Component({
  selector: 'app-admin-order-page',
  imports: [AdminPage, AdminRefused, NotFound, OrderView, Title],
  host: { style: 'display: contents' },
  template: `
    <app-admin-page [on]="answer">
      <ng-template>
        @if (answer.current?.admin?.order; as order) {
          <app-title text="Order | Admin | Hino Store" />
          <p><a href="/admin/orders">Back to the orders</a></p>
          <h1>Order {{ order.id.slice(0, 8) }}</h1>
          @if (form.done) {
            <p class="done" role="status">The order was shipped.</p>
          }
          <app-admin-refused [refusal]="form.refusal" />
          <p>Customer: <strong>{{ order.customer.name }}</strong> ({{ order.customer.email }})</p>
          @if (order.status === 'PAID') {
            <p><button [disabled]="form.pending" (click)="ship()">Ship the order</button></p>
          }
          <app-order-view [order]="order" />
        } @else {
          <app-not-found message="No such order" />
        }
      </ng-template>
    </app-admin-page>
  `,
})
export class AdminOrderPage {
  id = input.required<string>();
  answer = shop.admin.order;
  form = new Submission();

  ship() {
    const id = this.id();
    void this.form.run(() => shipOrder(id));
  }
}
