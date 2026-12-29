<!-- `/admin/products/new` -->
<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import { createProduct } from '../../store/admin-actions';
import { shop } from '../../store/instance.rune';
import { Submission } from '../../store/submission.rune';
import { useTitle } from '../../title.rune';
import AdminPage from './AdminPage.vue';
import ProductFields from './ProductFields.vue';
import Refused from './Refused.vue';
import { changedVariants, emptyRow, readForm } from './product-form';

const { choices } = shop.admin;
const form = new Submission();
const categories = $derived(choices.current?.categories ?? []);
useTitle(() => (choices.current ? 'New product | Admin | Hino Store' : undefined));
const rows = [emptyRow(), emptyRow(), emptyRow()];

function send(event: Event) {
  const { fields, rows } = readForm(new FormData(event.target as HTMLFormElement));
  const { refusal, variants, atRows } = changedVariants(rows);
  void form.run(async () => refusal ?? atRows(await createProduct({ ...fields, badge: fields.badge || null, variants })));
}
</script>

<template>
  <AdminPage :on="choices">
    <h1>New product</h1>
    <Refused :refusal="form.refusal" />
    <form class="wide" @submit.prevent="send">
      <ProductFields
        :fields="{ name: '', slug: '', description: '', badge: '', categoryId: categories[0]?.id ?? '', published: false }"
        :rows="rows"
        :choices="categories"
        :refusal="form.refusal"
      />
      <button :disabled="form.pending">Create the product</button>
    </form>
  </AdminPage>
</template>
