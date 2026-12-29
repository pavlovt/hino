<!-- `/admin/orders/:id` -->
<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import NotFound from '../../components/NotFound.vue';
import OrderView from '../../components/OrderView.vue';
import { shipOrder } from '../../store/admin-actions';
import { shop } from '../../store/instance.rune';
import { Submission } from '../../store/submission.rune';
import { useTitle } from '../../title.rune';
import AdminPage from './AdminPage.vue';
import Refused from './Refused.vue';

const props = defineProps<{ id: string }>();
const { admin } = shop;
const form = new Submission();
const order = $derived(admin.order.current?.admin?.order);
useTitle(() => (order ? 'Order | Admin | Hino Store' : undefined));
</script>

<template>
  <AdminPage :on="admin.order">
    <template v-if="order">
      <p><a href="/admin/orders">Back to the orders</a></p>
      <h1>Order {{ order.id.slice(0, 8) }}</h1>
      <p v-if="form.done" class="done" role="status">The order was shipped.</p>
      <Refused :refusal="form.refusal" />
      <p>Customer: <strong>{{ order.customer.name }}</strong> ({{ order.customer.email }})</p>
      <p v-if="order.status === 'PAID'">
        <button :disabled="form.pending" @click="form.run(() => shipOrder(props.id))">Ship the order</button>
      </p>
      <OrderView :order="order" />
    </template>
    <NotFound v-else message="No such order" />
  </AdminPage>
</template>
