<script setup lang="ts">
import type { Order } from 'store-documents/orders';
import { formatDateTime, paymentNames, stateNames } from '../format';
import { shop } from '../store/instance.rune';
import AddressLines from './AddressLines.vue';

defineProps<{ order: Order }>();
const { session } = shop;
</script>

<template>
  <dl class="facts">
    <dt>State</dt>
    <dd>{{ stateNames[order.status] }}</dd>
    <dt>Placed</dt>
    <dd><time :datetime="order.placedAt">{{ formatDateTime(order.placedAt) }} UTC</time></dd>
    <template v-if="order.payment">
      <dt>Payment</dt>
      <dd>{{ paymentNames[order.payment.status] }}, {{ session.money(order.payment.amount) }}</dd>
    </template>
    <template v-if="order.note">
      <dt>Note</dt>
      <dd>{{ order.note }}</dd>
    </template>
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
        <tr v-for="item in order.items" :key="item.id">
          <th scope="row">
            <a v-if="item.product" :href="`/products/${item.product.slug}`">{{ item.name }}</a>
            <span v-else>{{ item.name }}</span>
            <small v-for="option in item.options" :key="option.name">{{ option.name }}: {{ option.value }}</small>
          </th>
          <td>{{ item.quantity }}</td>
          <td>{{ session.money(item.unitPrice) }}</td>
          <td>{{ session.money(item.total) }}</td>
        </tr>
      </tbody>
      <tfoot>
        <tr v-if="order.discount !== 0">
          <th scope="row" colspan="3">Discount</th>
          <td>{{ session.money(order.discount) }}</td>
        </tr>
        <tr>
          <th scope="row" colspan="3">Total</th>
          <td>{{ session.money(order.total) }}</td>
        </tr>
      </tfoot>
    </table>
  </div>
  <h2>Delivery address</h2>
  <AddressLines :address="order.address" />
  <h2>History</h2>
  <ol>
    <li v-for="event in order.history" :key="event.at + event.status">
      {{ stateNames[event.status] }}: {{ formatDateTime(event.at) }} UTC
    </li>
  </ol>
</template>
