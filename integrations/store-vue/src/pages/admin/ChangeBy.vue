<!-- The field of one variant, for `readStock`. -->
<script setup lang="ts">
defineProps<{ variant: { id: string; sku: string } }>();
</script>

<template>
  <input type="number" step="1" :name="`by:${variant.id}`" :aria-label="`Change the stock of ${variant.sku} by`" />
</template>
