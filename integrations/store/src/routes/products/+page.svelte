<script lang="ts">
  import Listing from '#lib/shop/Listing.svelte'
  import '#lib/styles/shop.css'
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
</script>

<template lang="braceml">
  svelte:head > title 'All products - Hino Store'
  h1 'All products'
  Listing products={data.products} typed={data.typed} problems={data.problems} currency={data.layout.currency}
</template>
