<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import NotFound from '../components/NotFound.vue';
import Waiting from '../components/Waiting.vue';
import { shop } from '../store/instance.rune';
import { useTitle } from '../title.rune';
import Chips from './Chips.vue';
import Listing from './Listing.vue';

const props = defineProps<{ slug: string }>();
const { list } = shop.catalogue;
// `keepPrevious` shows the last list, which can be the one of another category.
const mine = $derived(list.current?.of === props.slug ? list.current : undefined);
useTitle(() => (mine?.category ? `${mine.category.name} - Hino Store` : undefined));
</script>

<template>
  <Waiting v-if="!mine" :on="list" />
  <NotFound v-else-if="!mine.category" message="There is no such category" />
  <template v-else>
    <nav class="crumbs" aria-label="You are here">
      <ol>
        <li><a href="/products">All products</a></li>
        <li v-if="mine.category.parent">
          <a :href="`/categories/${mine.category.parent.slug}`">{{ mine.category.parent.name }}</a>
        </li>
      </ol>
    </nav>
    <h1>{{ mine.category.name }}</h1>
    <p v-if="mine.category.description">{{ mine.category.description }}</p>
    <Chips
      v-if="mine.category.children.length > 0"
      :label="`Parts of ${mine.category.name}`"
      :categories="mine.category.children"
    />
    <Listing :products="mine.products" />
  </template>
</template>
