<script setup lang="ts">
import { $derived, $effect } from '@re-runes/vue';
import { shop } from '../store/instance.rune';

const { router, search } = shop;
const asked = $derived(router.url.searchParams.get('q') ?? '');

// Closed by every navigation.
$effect(() => {
  if (router.url.href) search.close();
});
</script>

<template>
  <div class="suggest">
    <form action="/search" method="get" role="search">
      <label>
        Search the store
        <input
          :key="asked"
          type="search"
          name="q"
          autocomplete="off"
          :value.attr="asked"
          @input="search.type(($event.target as HTMLInputElement).value)"
          @keydown.esc="search.close()"
        />
      </label>
      <button>Search</button>
    </form>
    <p class="unseen" role="status">{{ search.found.length > 0 ? `${search.found.length} suggestions below` : '' }}</p>
    <ul v-if="search.found.length > 0" class="suggestions">
      <li v-for="suggestion in search.found" :key="`${suggestion.__typename} ${suggestion.slug}`">
        <a v-if="suggestion.__typename === 'Product'" :href="`/products/${suggestion.slug}`">{{ suggestion.name }}</a>
        <a v-else :href="`/categories/${suggestion.slug}`">
          {{ suggestion.name }} <span class="quiet">(category)</span>
        </a>
      </li>
    </ul>
  </div>
</template>
