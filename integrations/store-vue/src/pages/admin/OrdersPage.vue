<!-- `/admin/orders`: without a choice, those that are to be shipped. -->
<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import StateFilter from '../../components/StateFilter.vue';
import { formatDateTime, stateNames } from '../../format';
import { withParams } from '../../store/filters';
import { shop } from '../../store/instance.rune';
import { chosenStates } from '../../store/orders.rune';
import { useTitle } from '../../title.rune';
import AdminPage from './AdminPage.vue';

const { admin, router, session } = shop;
const answer = $derived(admin.orders.current?.admin);
const list = $derived(answer?.orders);
const chosen = $derived(chosenStates(router.url));
useTitle(() => (admin.orders.current ? 'Orders | Admin | Hino Store' : undefined));
</script>

<template>
  <AdminPage :on="admin.orders">
    <h1>Orders</h1>
    <p>
      <a href="/admin/orders?status=PENDING">Waiting for payment: {{ answer?.unpaid?.total ?? 0 }}</a>
      {{ ' | ' }}
      <a href="/admin/orders?status=PAID">To be shipped: {{ answer?.toShip?.total ?? 0 }}</a>
    </p>
    <StateFilter :chosen="chosen.length > 0 ? chosen : ['PAID']" />
    <div v-if="list && list.items.length > 0" class="scroll" :aria-busy="admin.orders.loading">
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
          <tr v-for="order in list.items" :key="order.id">
            <th scope="row">
              <a :href="`/admin/orders/${order.id}`">
                Order {{ order.id.slice(0, 8) }} of {{ formatDateTime(order.placedAt) }}
              </a>
            </th>
            <td>{{ order.customer.name }}</td>
            <td>{{ stateNames[order.status] }}</td>
            <td>{{ session.money(order.total) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else>No orders to show.</p>
    <p v-if="list?.next"><a :href="withParams(router.url, { after: list.next })">More</a></p>
  </AdminPage>
</template>
