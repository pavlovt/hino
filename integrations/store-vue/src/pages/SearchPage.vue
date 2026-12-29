<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import Waiting from '../components/Waiting.vue';
import { shop } from '../store/instance.rune';
import { useTitle } from '../title.rune';
import Chips from './Chips.vue';
import Listing from './Listing.vue';

const { router } = shop;
const { list, found } = shop.catalogue;
const text = $derived(router.url.searchParams.get('q')?.trim());
const categories = $derived((found.current?.suggestions ?? []).filter((one) => one.__typename === 'Category'));
useTitle(() => 'Search - Hino Store');
</script>

<template>
  <h1>{{ text ? `Search for "${text}"` : 'Search' }}</h1>
  <Chips v-if="categories.length > 0" label="Categories of this name" :categories="categories" />
  <Listing v-if="list.current && list.current.of === undefined" :products="list.current.products" :words="false" />
  <Waiting v-else :on="list" />
</template>
