<script lang="ts">
  import { formatMoney, formatRating } from './format.ts'
  import type { Card } from './types.ts'

  let { product, currency, heading = 'h3' }: { product: Card; currency: string; heading?: 'h2' | 'h3' } =
    $props()
</script>

<template lang="braceml">
  article.card {
    if product.photo {
      img src={product.photo.url} alt={product.photo.alt} width=400 height=400 loading=lazy
    } else {
      div.no-photo aria-hidden=true 'No photo'
    }
    if product.badge {
      span.badge '{product.badge}'
    }
    svelte:element this={heading} {
      a href="/products/{product.slug}" '{product.name}'
    }
    p 'from {formatMoney(product.priceFrom, currency)}'
    if product.rating !== null {
      p.quiet '{formatRating(product.rating)}'
    }
    if !product.inStock {
      p.quiet 'Sold out'
    }
  }
</template>
