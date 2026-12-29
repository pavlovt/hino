<!-- What was refused, above a form of the shop. -->
<script setup lang="ts">
import type { Refusal } from 'store-client/client';

defineProps<{ refusal: Refusal | undefined }>();
</script>

<template>
  <div v-if="refusal" class="problem" role="alert">
    <p>{{ refusal.message }}</p>
    <p v-for="issue in refusal.issues" :key="issue.path">{{ issue.message }}</p>
  </div>
</template>
