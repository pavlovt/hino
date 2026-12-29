<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import Refused from '../components/Refused.vue';
import Waiting from '../components/Waiting.vue';
import { formatOptions } from '../format';
import { applyVoucher, changeCart } from 'store-client/actions';
import { whole } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import { useTitle } from '../title.rune';

const { cart, session } = shop;
const form = new Submission();
const lines = $derived(cart.current?.cart?.lines ?? []);
const products = $derived(lines.filter((line) => line.__typename === 'ProductLine'));
useTitle(() => (cart.current ? 'Your cart - Hino Store' : undefined));

function change(event: Event) {
  const { submitter } = event as SubmitEvent;
  const typed = new FormData(event.target as HTMLFormElement, submitter);
  // The button "Remove" of a line sends its id, and the other quantities are saved with it.
  const drop = typed.get('drop');
  const changes: { lineId: string; quantity: number }[] = [];
  for (const { id: lineId } of products) {
    const quantity = lineId === drop ? 0 : whole(String(typed.get(`quantity:${lineId}`) ?? ''));
    if (quantity === undefined) return form.refuse('A quantity is a whole number, such as 2');
    changes.push({ lineId, quantity });
  }
  // A voucher has no quantity field.
  if (drop !== null && !changes.some(({ lineId }) => lineId === drop)) changes.push({ lineId: String(drop), quantity: 0 });
  void form.run(() => changeCart(changes));
}

async function voucher(event: Event) {
  const element = event.target as HTMLFormElement;
  const code = String(new FormData(element).get('code') ?? '');
  if (await form.run(() => applyVoucher(code))) element.reset();
}
</script>

<template>
  <Waiting v-if="!cart.current" :on="cart" />
  <template v-else>
    <h1>Your cart</h1>
    <Refused :refusal="form.refusal" />
    <template v-if="lines.length === 0">
      <p>Your cart is empty.</p>
      <p><a href="/products">Look at the products</a></p>
    </template>
    <template v-else>
      <p v-if="products.some((line) => line.problem)" class="problem">
        Some lines cannot be ordered as they are. Change the quantity or remove them.
      </p>
      <form @submit.prevent="change">
        <!-- The first button of a form is the one that the Enter key presses, and it must not be "Remove". -->
        <button class="default-submit" tabindex="-1" aria-hidden="true">Update cart</button>
        <ul class="lines">
          <li v-for="line in lines" :key="line.id">
            <template v-if="line.__typename === 'ProductLine'">
              <img
                v-if="line.variant.product.photo"
                class="thumb"
                :src="line.variant.product.photo.url"
                :alt="line.variant.product.photo.alt"
                width="96"
                height="96"
              />
              <span v-else class="thumb" aria-hidden="true" />
              <div class="what">
                <a :href="`/products/${line.variant.product.slug}`">{{ line.variant.product.name }}</a>
                <span v-if="line.variant.options.length > 0" class="quiet">{{ formatOptions(line.variant.options) }}</span>
                <span class="quiet">{{ session.money(line.unitPrice) }} each</span>
                <strong v-if="line.problem === 'SOLD_OUT'" class="problem">Sold out</strong>
                <strong v-if="line.problem === 'NOT_ENOUGH'" class="problem">Only {{ line.variant.stock }} left</strong>
              </div>
              <label class="quantity">
                <span>
                  Quantity
                  <span class="unseen">of {{ line.variant.product.name }} {{ formatOptions(line.variant.options) }}</span>
                </span>
                <!-- A new field when the store has another quantity: what was typed stays after a refusal. -->
                <input
                  :key="line.quantity"
                  type="number"
                  :name="`quantity:${line.id}`"
                  min="0"
                  max="999"
                  required
                  :value.attr="line.quantity"
                />
              </label>
            </template>
            <div v-else class="what">
              <strong>Voucher {{ line.code }}</strong>
              <span class="quiet">{{ line.label }}</span>
            </div>
            <span class="amount">{{ session.money(line.total) }}</span>
            <button class="plain" name="drop" :value="line.id" formnovalidate :disabled="form.pending">
              Remove
              <span class="unseen">{{ line.__typename === 'ProductLine' ? line.variant.product.name : 'the voucher' }}</span>
            </button>
          </li>
        </ul>
        <button v-if="products.length > 0" class="second" :disabled="form.pending">Update cart</button>
      </form>

      <form class="inline" @submit.prevent="voucher">
        <label>
          Voucher code
          <input name="code" autocomplete="off" required />
        </label>
        <button class="second" :disabled="form.pending">Apply</button>
      </form>

      <dl v-if="cart.current.cart" class="totals">
        <dt>Subtotal</dt>
        <dd>{{ session.money(cart.current.cart.subtotal) }}</dd>
        <template v-if="cart.current.cart.total !== cart.current.cart.subtotal">
          <dt>Voucher</dt>
          <dd>{{ session.money(cart.current.cart.total - cart.current.cart.subtotal) }}</dd>
        </template>
        <dt class="total">Total</dt>
        <dd id="total" class="total">{{ session.money(cart.current.cart.total) }}</dd>
      </dl>
      <p v-if="products.length > 0"><a class="button" href="/checkout">Go to checkout</a></p>
    </template>
  </template>
</template>
