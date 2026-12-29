import { Component, input } from '@angular/core';
import type { Address, Order } from 'store-documents/orders';
import { formatDateTime, paymentNames, stateNames } from '../format';
import { shop } from 'store-client/shop.rune';

@Component({
  selector: 'app-address-lines',
  host: { style: 'display: contents' },
  template: `
    <address>
      <span>{{ address().name }}</span>
      <span>{{ address().street }}</span>
      @if (address().extra) {
        <span>{{ address().extra }}</span>
      }
      <span>{{ address().postcode }} {{ address().city }}</span>
      <span>{{ address().country }}</span>
    </address>
  `,
})
export class AddressLines {
  address = input.required<Address>();
}

@Component({
  selector: 'app-order-view',
  imports: [AddressLines],
  host: { style: 'display: contents' },
  template: `
    <dl class="facts">
      <dt>State</dt>
      <dd>{{ stateNames[order().status] }}</dd>
      <dt>Placed</dt>
      <dd><time [attr.datetime]="order().placedAt">{{ formatDateTime(order().placedAt) }} UTC</time></dd>
      @if (order().payment; as payment) {
        <dt>Payment</dt>
        <dd>{{ paymentNames[payment.status] }}, {{ session.money(payment.amount) }}</dd>
      }
      @if (order().note) {
        <dt>Note</dt>
        <dd>{{ order().note }}</dd>
      }
    </dl>
    <h2>Items</h2>
    <div class="scroll">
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
          @for (item of order().items; track item.id) {
            <tr>
              <th scope="row">
                @if (item.product) {
                  <a [href]="'/products/' + item.product.slug">{{ item.name }}</a>
                } @else {
                  <span>{{ item.name }}</span>
                }
                @for (option of item.options; track option.name) {
                  <small>{{ option.name }}: {{ option.value }}</small>
                }
              </th>
              <td>{{ item.quantity }}</td>
              <td>{{ session.money(item.unitPrice) }}</td>
              <td>{{ session.money(item.total) }}</td>
            </tr>
          }
        </tbody>
        <tfoot>
          @if (order().discount !== 0) {
            <tr>
              <th scope="row" colspan="3">Discount</th>
              <td>{{ session.money(order().discount) }}</td>
            </tr>
          }
          <tr>
            <th scope="row" colspan="3">Total</th>
            <td>{{ session.money(order().total) }}</td>
          </tr>
        </tfoot>
      </table>
    </div>
    <h2>Delivery address</h2>
    <app-address-lines [address]="order().address" />
    <h2>History</h2>
    <ol>
      @for (event of order().history; track event.at + event.status) {
        <li>{{ stateNames[event.status] }}: {{ formatDateTime(event.at) }} UTC</li>
      }
    </ol>
  `,
})
export class OrderView {
  order = input.required<Order>();
  session = shop.session;
  stateNames = stateNames;
  paymentNames = paymentNames;
  formatDateTime = formatDateTime;
}
