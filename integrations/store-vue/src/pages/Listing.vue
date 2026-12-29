<!-- The filters, the cards and the link to the next page. -->
<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import type { CardPage } from 'store-documents/catalogue';
import Cards from '../components/Cards.vue';
import { readFilters, SORTS, withParams } from 'store-client/filters';
import { shop } from 'store-client/shop.rune';

/** `words` is false where the page has a search box of its own. */
withDefaults(defineProps<{ products: CardPage | null | undefined; words?: boolean }>(), { words: true });

const { router } = shop;
const { list } = shop.catalogue;
const filters = $derived(readFilters(router.url.searchParams));
const chosen = (is: boolean) => (is || undefined);
</script>

<template>
  <form class="filters" method="get" role="search" aria-label="Filter the products">
    <!-- New fields for a new address, so that they show what it says. The button stays, and the focus on it. -->
    <template v-for="search in [router.url.search]" :key="search">
      <label v-if="words">
        Words
        <input type="search" name="q" :value.attr="filters.typed.text" />
      </label>
      <input v-else type="hidden" name="q" :value="filters.typed.text" />
      <label>
        Price from
        <input inputmode="decimal" name="min" :value.attr="filters.typed.min" />
      </label>
      <label>
        Price to
        <input inputmode="decimal" name="max" :value.attr="filters.typed.max" />
      </label>
      <label>
        Rating
        <select name="rating">
          <option value="">Any</option>
          <option v-for="n in [4, 3, 2]" :key="n" :value="n" :selected.attr="chosen(filters.typed.rating === String(n))">
            {{ n }} stars or more
          </option>
        </select>
      </label>
      <label class="check">
        <input type="checkbox" name="stock" value="1" :checked.attr="chosen(filters.typed.stock)" />
        <span>In stock</span>
      </label>
      <label>
        Sort
        <select name="sort">
          <option
            v-for="sort in SORTS"
            :key="sort.value"
            :value="sort.value"
            :selected.attr="chosen(filters.typed.sort === sort.value)"
          >
            {{ sort.label }}
          </option>
        </select>
      </label>
    </template>
    <button>Show</button>
  </form>
  <p v-for="problem in filters.problems" :key="problem" class="problem" role="alert">{{ problem }}</p>
  <!-- The cards below are those of the last address that was answered. -->
  <p v-if="list.error" class="problem" role="alert">
    The products could not be loaded.
    <button class="plain" @click="list.refetch()">Try again</button>
  </p>
  <div v-if="products && products.items.length > 0" :aria-busy="list.loading">
    <p class="quiet" role="status">{{ products.total }} products</p>
    <Cards :items="products.items" heading="h2" />
  </div>
  <p v-else>No product matches.</p>
  <p>
    <a v-if="router.url.searchParams.has('after')" :href="withParams(router.url, { after: null })">First page</a>
    {{ ' ' }}
    <a v-if="products?.next" :href="withParams(router.url, { after: products.next })" rel="next">More</a>
  </p>
</template>
