<script lang="ts">
  import { page } from '$app/state'
</script>

<template lang="braceml">
  h1 '{page.status}'
  p '{page.error?.message}'
  p {
    a href="/" 'Go to the home page'
  }
</template>
