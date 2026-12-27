<script lang="ts">
  import Listing from '#lib/shop/Listing.svelte'
  import '#lib/styles/shop.css'
  import type { PageProps } from './$types'

  let { data, params }: PageProps = $props()
  let category = $derived(data.category)
</script>

<template lang="braceml">
  svelte:head > title '{category.name} - Hino Store'
  nav.crumbs aria-label="You are here" {
    ol {
      li > a href="/products" 'All products'
      if category.parent {
        li > a href="/categories/{category.parent.slug}" '{category.parent.name}'
      }
    }
  }
  h1 '{category.name}'
  if category.description {
    p '{category.description}'
  }
  if category.children?.length {
    ul.chips aria-label="Parts of {category.name}" {
      each category.children as child (child.slug) {
        li > a href="/categories/{child.slug}" '{child.name}'
      }
    }
  }
  // A new list for another category, so that nothing typed for the last one stays.
  key params.slug {
    Listing(
      products={category.products}
      typed={data.typed}
      problems={data.problems}
      currency={data.layout.currency}
    )
  }
</template>
