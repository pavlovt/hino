<script setup lang="ts">
import { $derived, $effect } from '@re-runes/vue';
import Waiting from '../components/Waiting.vue';
import { issueAt } from 'store-client/client';
import { formatOptions } from '../format';
import { noSession, placeOrder } from 'store-client/actions';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import { useTitle } from '../title.rune';

const FIELDS = [
  ['name', 'Name', 'shipping name'],
  ['street', 'Street and number', 'shipping address-line1'],
  ['extra', 'Floor or flat (not needed)', 'shipping address-line2'],
  ['postcode', 'Postcode', 'shipping postal-code'],
  ['city', 'City', 'shipping address-level2'],
  ['country', 'Country, two letters such as BG', 'shipping country'],
] as const;

const { checkout, session } = shop;
const form = new Submission();
useTitle(() => (checkout.current?.viewer ? 'Checkout - Hino Store' : undefined));

// Not from an old answer that is asked for again: the visitor may have signed in meanwhile, in another tab.
const isGuest = $derived(checkout.current?.viewer === null && !checkout.loading);
$effect(() => {
  if (isGuest) noSession('/checkout');
});

const viewer = $derived(checkout.current?.viewer);
const cart = $derived(checkout.current?.cart);
const lines = $derived(cart?.lines ?? []);
const products = $derived(lines.filter((line) => line.__typename === 'ProductLine'));
// The products that the store cannot deliver as they are in the cart.
const short = $derived(products.flatMap((line) => (line.problem ? [line.variant.product.name] : [])));

const problem = (name: string) => issueAt(form.refusal, `input.address.${name}`);
const kept = (name: (typeof FIELDS)[number][0]) =>
  viewer?.lastAddress?.[name] ?? (name === 'name' ? viewer?.name : '') ?? '';

function order(event: Event) {
  const typed = new FormData(event.target as HTMLFormElement);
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
    expectedTotal: cart?.total ?? 0,
    paymentToken: text('paymentToken'),
    note: text('note') || null,
    keepAddress: typed.has('keepAddress'),
  };
  void form.run(() => placeOrder(input));
}
</script>

<template>
  <Waiting v-if="!viewer" :on="checkout" />
  <template v-else>
    <h1>Checkout</h1>
    <div v-if="form.refusal" class="problem" role="alert">
      <p v-if="form.refusal.reason === 'TOTAL_CHANGED' && cart">
        The total has changed since you saw it. It is now {{ session.money(cart.total) }}. Look at the order and send it
        again.
      </p>
      <template v-else-if="form.refusal.reason === 'SOLD_OUT' && short.length > 0">
        <p>Nothing was ordered. Not available in this quantity: {{ short.join(', ') }}.</p>
        <p><a href="/cart">Change the cart</a></p>
      </template>
      <p v-else>{{ form.refusal.message }}</p>
    </div>
    <template v-if="products.length === 0">
      <p>Your cart is empty.</p>
      <p><a href="/products">Look at the products</a></p>
    </template>
    <template v-else>
      <section aria-labelledby="order-title">
        <h2 id="order-title">Your order</h2>
        <ul class="lines">
          <li v-for="line in lines" :key="line.id">
            <div v-if="line.__typename === 'ProductLine'" class="what">
              <span>{{ line.quantity }} x {{ line.variant.product.name }}</span>
              <span v-if="line.variant.options.length > 0" class="quiet">{{ formatOptions(line.variant.options) }}</span>
              <strong v-if="line.problem === 'SOLD_OUT'" class="problem">Sold out</strong>
              <strong v-if="line.problem === 'NOT_ENOUGH'" class="problem">Not that many left</strong>
            </div>
            <div v-else class="what">
              <span>Voucher {{ line.code }}: {{ line.label }}</span>
            </div>
            <span class="amount">{{ session.money(line.total) }}</span>
          </li>
        </ul>
        <dl v-if="cart" class="totals">
          <dt>Subtotal</dt>
          <dd>{{ session.money(cart.subtotal) }}</dd>
          <dt class="total">Total</dt>
          <dd id="total" class="total">{{ session.money(cart.total) }}</dd>
        </dl>
        <p><a href="/cart">Change the cart</a></p>
      </section>

      <form class="checkout" @submit.prevent="order">
        <fieldset>
          <legend>Address</legend>
          <div v-for="[name, label, autocomplete] in FIELDS" :key="name" style="display: contents">
            <label>
              <span>{{ label }}</span>
              <input
                :name="name"
                :autocomplete="autocomplete"
                :required="name !== 'extra'"
                :minlength="name === 'country' ? 2 : undefined"
                :maxlength="name === 'country' ? 2 : undefined"
                :value.attr="kept(name)"
                :aria-invalid="problem(name) ? true : undefined"
                :aria-describedby="problem(name) ? `${name}-error` : undefined"
              />
            </label>
            <span v-if="problem(name)" :id="`${name}-error`" class="error">{{ problem(name) }}</span>
          </div>
          <label class="check">
            <input type="checkbox" name="keepAddress" :checked.attr="true" />
            <span>Start the next checkout with this address</span>
          </label>
        </fieldset>
        <fieldset>
          <legend>Payment</legend>
          <label>
            <span>Payment token</span>
            <input name="paymentToken" autocomplete="off" required aria-describedby="token-hint" />
          </label>
          <p id="token-hint" class="quiet">
            The payment is faked. <code>pays</code> is paid a moment later, <code>fails</code> starts and then fails, and
            anything else is refused at once.
          </p>
        </fieldset>
        <fieldset>
          <legend>Note</legend>
          <label>
            <span>For the store (not needed)</span>
            <textarea name="note" maxlength="1000" />
          </label>
          <span v-if="issueAt(form.refusal, 'input.note')" class="error">{{ issueAt(form.refusal, 'input.note') }}</span>
        </fieldset>
        <button :disabled="form.pending">Order and pay {{ cart ? session.money(cart.total) : '' }}</button>
      </form>
    </template>
  </template>
</template>
