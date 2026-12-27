<script lang="ts">
  import Listing from '#lib/shop/Listing.svelte'
  import '#lib/styles/shop.css'
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
  let text = $derived(data.typed.text.trim())
  let title = $derived(text ? `Search for "${text}"` : 'Search')
</script>

<template lang="braceml">
  svelte:head > title 'Search - Hino Store'
  h1 '{title}'
  if data.categories.length > 0 {
    ul.chips aria-label="Categories of this name" {
      each data.categories as category (category.slug) {
        li > a href="/categories/{category.slug}" '{category.name}'
      }
    }
  }
  // New fields for a new search, so that they show what the address says.
  key data.typed.text {
    Listing(
      products={data.products}
      typed={data.typed}
      problems={data.problems}
      currency={data.layout.currency}
      words={false}
    )
  }
</template>
