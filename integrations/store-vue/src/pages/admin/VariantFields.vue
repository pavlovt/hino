<script setup lang="ts">
import type { EditedProduct } from 'store-documents/admin';
import { issueAt, type Refusal } from 'store-client/client';
import Field from '../../components/Field.vue';
import { shop } from 'store-client/shop.rune';
import type { Row } from './product-form';

const props = defineProps<{ rows: Row[]; refusal: Refusal | undefined; variants?: EditedProduct['variants'] }>();
const { session } = shop;
const supplierPrice = (row: Row) => props.variants?.find(({ id }) => id === row.id)?.supplierPrice;
</script>

<template>
  <fieldset v-for="(row, i) in rows" :key="row.id || i" class="variant">
    <legend>{{ row.id ? `Variant ${row.sku}` : 'New variant' }}</legend>
    <input type="hidden" :name="`v.${i}.id`" :value="row.id" />
    <Field label="SKU" :name="`v.${i}.sku`" :initial="row.sku" :problem="issueAt(refusal, `variants.${i}.sku`)" />
    <Field
      :label="`Price in ${session.layout.current?.currency ?? ''}`"
      :name="`v.${i}.price`"
      inputmode="decimal"
      :initial="row.price"
      :problem="issueAt(refusal, `variants.${i}.price`)"
    />
    <template v-for="(option, k) in row.options" :key="k">
      <Field :label="`Option ${k + 1}`" :name="`v.${i}.option.${k}.name`" :initial="option.name" />
      <Field :label="`Value ${k + 1}`" :name="`v.${i}.option.${k}.value`" :initial="option.value" />
    </template>
    <p v-if="supplierPrice(row) != null" class="quiet">Supplier price: {{ session.money(supplierPrice(row)!) }}</p>
  </fieldset>
</template>
