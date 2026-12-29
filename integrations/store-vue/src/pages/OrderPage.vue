<script setup lang="ts">
import { $derived, $effect } from '@re-runes/vue';
import Field from '../components/Field.vue';
import OrderView from '../components/OrderView.vue';
import Waiting from '../components/Waiting.vue';
import { cancelOrder, noSession, paymentEnded, payOrder } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import { useTitle } from '../title.rune';

const props = defineProps<{ id: string }>();
const { orders, router } = shop;
const answer = orders.one;
const form = new Submission();

const order = $derived(answer.current?.viewer?.order);
const isGuest = $derived(answer.current?.viewer === null && !answer.loading);
useTitle(() => (order ? 'Your order | Hino Store' : undefined));
$effect(() => {
  if (isGuest) noSession(`/account/orders/${props.id}`);
});

// The page asks again until the payment has ended. Not while a request runs: `refetch()` would start it anew, and an
// API that needs longer than the timer would never be heard.
const open = $derived(order?.status === 'PENDING' && order.payment?.status === 'OPEN');
$effect(() => {
  if (!open || answer.loading) return;
  const timer = setTimeout(() => void answer.refetch(), 1500);
  return () => clearTimeout(timer);
});
// Runs when `open` turns false, and when the page is left before that: nobody hears of the end then.
$effect(() => (open ? paymentEnded : undefined));

function pay(event: Event) {
  const paymentToken = String(new FormData(event.target as HTMLFormElement).get('paymentToken') ?? '');
  void form.run(() => payOrder({ id: props.id, paymentToken }));
}
</script>

<template>
  <!-- An order that is not there is an error of its field: the page shows it as it shows any other. -->
  <div v-if="!order" class="acc"><Waiting :on="answer" /></div>
  <div v-else class="acc">
    <p><a href="/account">Back to your account</a></p>
    <h1>Order {{ order.id.slice(0, 8) }}</h1>
    <p
      v-if="router.url.searchParams.get('payment') === 'failed' && order.status === 'PENDING' && !form.done"
      class="problem"
      role="alert"
    >
      The payment did not go through. The order is kept: you can pay again below.
    </p>
    <p v-if="form.refusal" class="problem" role="alert">{{ form.refusal.message }}</p>
    <OrderView :order="order" />
    <section v-if="order.status === 'PENDING'" aria-labelledby="pay">
      <h2 id="pay">Pay or cancel</h2>
      <p v-if="open" role="status">A payment is being processed.</p>
      <div class="actions">
        <form class="fields" @submit.prevent="pay">
          <Field
            label="Payment token"
            name="paymentToken"
            required
            autocomplete="off"
            hint="The payment is faked: pays is paid, fails fails later, anything else is refused at once."
          />
          <button :disabled="form.pending">Pay again</button>
        </form>
        <form @submit.prevent="form.run(() => cancelOrder(props.id))">
          <button :disabled="form.pending">Cancel the order</button>
        </form>
      </div>
    </section>
  </div>
</template>
