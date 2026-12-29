<script setup lang="ts">
defineProps<{ label: string; categories: readonly { slug: string; name: string }[] }>();
</script>

<template>
  <ul class="chips" :aria-label="label">
    <li v-for="category in categories" :key="category.slug">
      <a :href="`/categories/${category.slug}`">{{ category.name }}</a>
    </li>
  </ul>
</template>
