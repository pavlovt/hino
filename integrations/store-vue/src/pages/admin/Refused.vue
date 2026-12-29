<!-- What was refused, above the forms of a page. -->
<script setup lang="ts">
import type { Refusal } from 'store-client/client';

defineProps<{ refusal: Refusal | undefined }>();

/** `variants.0.sku` as "variant 1 sku". */
const named = (path: string) =>
  path.replace(/^variants\.(\d+)/, (_, at: string) => `variant ${Number(at) + 1}`).replaceAll('.', ' ');
</script>

<template>
  <div v-if="refusal" class="problem" role="alert">
    <p>{{ refusal.message }}</p>
    <ul v-if="refusal.issues.length > 0">
      <li v-for="issue in refusal.issues" :key="issue.path + issue.message">{{ named(issue.path) }}: {{ issue.message }}</li>
    </ul>
  </div>
</template>
