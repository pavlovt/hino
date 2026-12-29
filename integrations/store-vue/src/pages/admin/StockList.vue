<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import { changeStock } from 'store-client/admin-actions';
import { withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';
import { Submission } from 'store-client/submission.rune';
import ChangeBy from './ChangeBy.vue';
import Refused from './Refused.vue';
import { readStock } from './stock-form';

const { admin, router, session } = shop;
const form = new Submission();
const list = $derived(admin.products.current?.admin?.products);

async function send(event: Event) {
  const element = event.target as HTMLFormElement;
  const changes = readStock(new FormData(element));
  if (typeof changes === 'string') return form.refuse(changes);
  // Emptied, so that no change is sent again.
  if (await form.run(() => changeStock(changes))) element.reset();
}
</script>

<template>
  <p v-if="form.done" class="done" role="status">The stock was changed.</p>
  <Refused :refusal="form.refusal" />
  <template v-if="list && list.items.length > 0">
    <p class="quiet">Products found: {{ list.total }}. The least stock first.</p>
    <form :aria-busy="admin.products.loading" @submit.prevent="send">
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col">SKU</th>
              <th scope="col">Price</th>
              <th scope="col">Stock</th>
              <th scope="col">Change by</th>
            </tr>
          </thead>
          <tbody v-for="product in list.items" :key="product.id">
            <tr v-for="(variant, i) in product.variants" :key="variant.id">
              <th v-if="i === 0" scope="rowgroup" :rowspan="product.variants.length">
                <a :href="`/admin/products/${product.id}`">{{ product.name }}</a>
                <small>{{ product.category.name }}</small>
                <small v-if="!product.published">Not published</small>
              </th>
              <td>{{ variant.sku }}</td>
              <td>{{ session.money(variant.price) }}</td>
              <td>{{ variant.stock }}</td>
              <td><ChangeBy :variant="variant" /></td>
            </tr>
          </tbody>
        </table>
      </div>
      <button :disabled="form.pending">Change the stock</button>
    </form>
  </template>
  <p v-else>No products to show.</p>
  <p v-if="list?.next"><a :href="withParams(router.url, { after: list.next })">More</a></p>
</template>
