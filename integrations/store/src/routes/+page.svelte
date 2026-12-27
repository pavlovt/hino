<script lang="ts">
  import ProductCard from '#lib/shop/ProductCard.svelte'
  import type { Card } from '#lib/shop/types.ts'
  import '#lib/styles/shop.css'
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
  let currency = $derived(data.layout.currency)
</script>

<template lang="braceml">
  svelte:head > title 'Hino Store'
  h1 'Hino Store'

  snippet cards(items: Card[]) {
    ul.cards {
      each items as product (product.id) {
        li > ProductCard product={product} currency={currency}
      }
    }
  }

  section aria-labelledby=newest-title {
    h2#newest-title 'New in the store'
    @render cards(data.newest?.items ?? [])
    p > a href="/products" 'All products'
  }
  section aria-labelledby=rated-title {
    h2#rated-title 'Best rated'
    @render cards(data.bestRated?.items ?? [])
    p > a href="/products?sort=RATING" 'More by rating'
  }
  each data.categories ?? [] as category (category.slug) {
    section aria-labelledby="{category.slug}-title" {
      h2 id="{category.slug}-title" > a href="/categories/{category.slug}" '{category.name}'
      @render cards(category.products?.items ?? [])
    }
  }
</template>
