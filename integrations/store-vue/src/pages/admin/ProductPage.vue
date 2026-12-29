<!-- `/admin/products/:id` -->
<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import NotFound from '../../components/NotFound.vue';
import { shop } from '../../store/instance.rune';
import { useTitle } from '../../title.rune';
import AdminPage from './AdminPage.vue';
import Editor from './Editor.vue';

const props = defineProps<{ id: string }>();
const { product: answer } = shop.admin;
const product = $derived(answer.current?.admin?.product);
useTitle(() => (product?.id === props.id ? `${product.name} | Admin | Hino Store` : undefined));
</script>

<template>
  <AdminPage :on="answer">
    <Editor v-if="product?.id === id" :product="product" />
    <NotFound v-else message="No such product" />
  </AdminPage>
</template>
