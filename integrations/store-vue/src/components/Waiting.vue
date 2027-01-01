<!-- In place of a page whose answer is not there: why, or that it is on its way. -->
<script setup lang="ts">
import type { Resource } from '@re-runes/vue/reactivity';
import { refused } from 'store-client/client';

defineProps<{ on: Pick<Resource<unknown>, 'current' | 'loading' | 'error' | 'refetch'> }>();
</script>

<template>
  <p v-if="!on.error" class="quiet">Loading…</p>
  <template v-else>
    <h1>{{ refused(on.error)?.status ?? 500 }}</h1>
    <p>{{ refused(on.error)?.message ?? 'The store did not answer.' }}</p>
    <p><button @click="on.refetch()">Try again</button> <a href="/">Go to the home page</a></p>
  </template>
</template>
