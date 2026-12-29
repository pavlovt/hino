<!--
  The two parts of the form have a key each: what they show. So a part is made anew when the store has other values for
  it, and what was typed stays when it has not, as after a refusal or a change of the stock.
-->
<script setup lang="ts">
import type { Choices, EditedProduct } from 'store-documents/admin';
import type { Refusal } from 'store-client/client';
import type { Fields, Row } from './product-form';
import TextFields from './TextFields.vue';
import VariantFields from './VariantFields.vue';

defineProps<{
  fields: Fields;
  rows: Row[];
  choices: Choices;
  refusal: Refusal | undefined;
  /** The variants that there are, for the supplier's price. Left out for a new product. */
  variants?: EditedProduct['variants'];
}>();
</script>

<template>
  <TextFields :key="JSON.stringify(fields)" :fields="fields" :choices="choices" :refusal="refusal" />
  <h2>Variants</h2>
  <VariantFields :key="`variants ${JSON.stringify(rows)}`" :rows="rows" :refusal="refusal" :variants="variants" />
</template>
