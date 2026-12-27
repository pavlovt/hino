<script lang="ts">
  import type { PageProps } from './$types'

  let { data, form }: PageProps = $props()
</script>

<template lang="braceml">
  h1 'Hino Store'
  if form?.message {
    p.problem role=alert '{form.message}'
  }
  h2 '{data.title}'
  if data.products.length === 0 {
    p 'Nothing was found.'
  } else {
    ul.products {
      each data.products as product (product.id) {
        li {
          span '{product.name}'
          if product.variants.find((variant) => variant.stock > 0) {
            form method=post action="?/add" {
              input type=hidden name=variantId value={product.variants.find((variant) => variant.stock > 0)?.id}
              button 'Add to cart'
            }
          } else {
            small 'Sold out'
          }
        }
      }
    }
  }
</template>
