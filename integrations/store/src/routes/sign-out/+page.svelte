<script lang="ts">
  import { enhance } from '$app/forms'
</script>

<template lang="braceml">
  svelte:head > title 'Sign out | Hino Store'
  h1 'Sign out'
  form method=post {@attach enhance()} {
    button 'Sign out'
  }
</template>
