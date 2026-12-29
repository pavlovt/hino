<script setup lang="ts">
defineProps<{ message: string }>();
</script>

<template>
  <h1>404</h1>
  <p>{{ message }}</p>
  <p><a href="/">Go to the home page</a></p>
</template>
