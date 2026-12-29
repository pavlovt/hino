<script setup lang="ts">
import { $derived, $effect } from '@re-runes/vue';
import AddressLines from '../components/AddressLines.vue';
import StateFilter from '../components/StateFilter.vue';
import Waiting from '../components/Waiting.vue';
import { formatDateTime, stateNames } from '../format';
import { noSession } from 'store-client/actions';
import { withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { chosenStates } from 'store-client/orders.rune';
import { useTitle } from '../title.rune';

const { account, router, session } = shop;
const orders = shop.orders.list;
useTitle(() => 'Your account | Hino Store');

const isGuest = $derived(account.current?.viewer === null && !account.loading);
$effect(() => {
  if (isGuest) noSession(router.url.pathname + router.url.search);
});

const viewer = $derived(account.current?.viewer);
const list = $derived(orders.current?.viewer?.orders);
</script>

<template>
  <div class="acc">
    <h1>Your account</h1>
    <template v-if="viewer">
      <p>Signed in as <strong>{{ viewer.name }}</strong> ({{ viewer.email }}).</p>
      <h2>Kept address</h2>
      <AddressLines v-if="viewer.lastAddress" :address="viewer.lastAddress" />
      <p v-else>No address is kept yet. The checkout can keep one.</p>
    </template>
    <Waiting v-else :on="account" />
    <h2>Orders</h2>
    <StateFilter :chosen="chosenStates(router.url)" />
    <Waiting v-if="!list" :on="orders" />
    <p v-else-if="list.items.length === 0">No orders to show.</p>
    <template v-else>
      <p class="quiet">Orders found: {{ list.total }}</p>
      <div class="scroll" :aria-busy="orders.loading">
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
            <tr v-for="order in list.items" :key="order.id">
              <th scope="row">
                <a :href="`/account/orders/${order.id}`">
                  Order {{ order.id.slice(0, 8) }} of {{ formatDateTime(order.placedAt) }}
                </a>
              </th>
              <td>{{ order.items.map((item) => `${item.quantity} x ${item.name}`).join(', ') }}</td>
              <td>{{ stateNames[order.status] }}</td>
              <td>{{ session.money(order.total) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <p v-if="list?.next"><a :href="withParams(router.url, { after: list.next })">More</a></p>
  </div>
</template>
