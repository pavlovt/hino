<script lang="ts">
  import '#lib/styles/account.css'
  import type { LayoutProps } from './$types'

  let { children }: LayoutProps = $props()
</script>

<template lang="braceml">
  div.acc {
    @render children()
  }
</template>
