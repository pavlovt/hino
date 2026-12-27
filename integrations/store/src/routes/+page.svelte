<script lang="ts">
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
  let clicks = $state(0)
</script>

<template lang="braceml">
  h1 'Store'
  p id=viewer "Viewer: {data.viewer ?? 'nobody'}"
  ul {
    each data.products as product (product.id) {
      li '{product.name}'
    }
  }
  button onclick={() => clicks++} 'Clicked {clicks} times'
</template>
