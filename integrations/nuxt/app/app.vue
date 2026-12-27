<script setup lang="ts">
useHead({ titleTemplate: (title) => (title && title !== 'Tracker' ? `${title} · Tracker` : 'Tracker') })
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
