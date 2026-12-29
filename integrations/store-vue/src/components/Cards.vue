<script setup lang="ts">
import type { Card } from 'store-documents/catalogue';
import { formatRating } from '../format';
import { shop } from 'store-client/shop.rune';

withDefaults(defineProps<{ items: readonly Card[]; heading?: 'h2' | 'h3' }>(), { heading: 'h3' });
const { session } = shop;
</script>

<template>
  <ul class="cards">
    <li v-for="product in items" :key="product.id">
      <article class="card">
        <img
          v-if="product.photo"
          :src="product.photo.url"
          :alt="product.photo.alt"
          width="400"
          height="400"
          loading="lazy"
        />
        <div v-else class="no-photo" aria-hidden="true">No photo</div>
        <span v-if="product.badge" class="badge">{{ product.badge }}</span>
        <component :is="heading"><a :href="`/products/${product.slug}`">{{ product.name }}</a></component>
        <p>from {{ session.money(product.priceFrom) }}</p>
        <p v-if="product.rating !== null" class="quiet">{{ formatRating(product.rating) }}</p>
        <p v-if="!product.inStock" class="quiet">Sold out</p>
      </article>
    </li>
  </ul>
</template>
