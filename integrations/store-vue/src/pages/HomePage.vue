<script setup lang="ts">
import Cards from '../components/Cards.vue';
import Waiting from '../components/Waiting.vue';
import { shop } from '../store/instance.rune';
import { useTitle } from '../title.rune';

const { home } = shop;
useTitle(() => (home.current ? 'Hino Store' : undefined));

/** The parts of the page. One that failed is null, and is left out: see `home` in shop.rune.ts. */
const sections = () => {
  const data = home.current?.data;
  return [
    { id: 'newest', title: 'New in the store', items: data?.newest?.items, more: { href: '/products', text: 'All products' } },
    {
      id: 'rated',
      title: 'Best rated',
      items: data?.bestRated?.items,
      more: { href: '/products?sort=RATING', text: 'More by rating' },
    },
    ...(data?.categories ?? []).map(({ slug, name, products }) => ({
      id: slug,
      title: name,
      href: `/categories/${slug}`,
      items: products?.items,
    })),
  ];
};
</script>

<template>
  <Waiting v-if="!home.current" :on="home" />
  <template v-else>
    <h1>Hino Store</h1>
    <p v-if="home.current.errors.length > 0" class="problem" role="alert">
      A part of this page could not be loaded.
      <button class="plain" @click="home.refetch()">Try again</button>
    </p>
    <template v-for="section in sections()" :key="section.id">
      <section v-if="section.items" :aria-labelledby="`${section.id}-title`">
        <h2 :id="`${section.id}-title`">
          <a v-if="'href' in section" :href="section.href">{{ section.title }}</a>
          <template v-else>{{ section.title }}</template>
        </h2>
        <Cards :items="section.items" />
        <p v-if="'more' in section"><a :href="section.more.href">{{ section.more.text }}</a></p>
      </section>
    </template>
  </template>
</template>
