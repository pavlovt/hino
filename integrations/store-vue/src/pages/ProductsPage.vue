<script setup lang="ts">
import Waiting from '../components/Waiting.vue';
import { shop } from 'store-client/shop.rune';
import { useTitle } from '../title.rune';
import Listing from './Listing.vue';

const { list } = shop.catalogue;
useTitle(() => 'All products - Hino Store');
</script>

<template>
  <h1>All products</h1>
  <Listing v-if="list.current && list.current.of === undefined" :products="list.current.products" />
  <Waiting v-else :on="list" />
</template>
