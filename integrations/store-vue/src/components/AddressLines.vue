<script setup lang="ts">
import type { Address } from 'store-documents/orders';

defineProps<{ address: Address }>();
</script>

<template>
  <address>
    <span>{{ address.name }}</span>
    <span>{{ address.street }}</span>
    <span v-if="address.extra">{{ address.extra }}</span>
    <span>{{ address.postcode }} {{ address.city }}</span>
    <span>{{ address.country }}</span>
  </address>
</template>
