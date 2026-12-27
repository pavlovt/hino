<script lang="ts">
  import { enhance } from '$app/forms'
  import Field from '#lib/account/Field.svelte'
  import { formatMoney } from '#lib/shop/format.ts'
  import Refused from '#lib/admin/Refused.svelte'
  import type { PageProps } from './$types'

  let { data, form }: PageProps = $props()
  let currency = $derived(data.layout.currency)
</script>

<template lang="braceml">
  svelte:head > title 'Products | Admin | Hino Store'
  h1 'Products'
  if data.done === 'stock' && !form {
    p.done role=status 'The stock was changed.'
  }
  if form?.message {
    Refused message={form.message} issues={form.issues}
  }
  form.filters method=get {
    Field label="Name or SKU" name=text type=search value={data.filter.text}
    Field label="Stock at most" name=maxStock type=number min=0 value={data.filter.maxStock}
    div.field {
      label for=published 'In the store'
      select id=published name=published {
        option value="" 'All'
        option value=yes selected={data.filter.published === 'yes'} 'Published'
        option value=no selected={data.filter.published === 'no'} 'Not published'
      }
    }
    button 'Filter'
  }
  if data.products && data.products.items.length > 0 {
    p.quiet 'Products found: {data.products.total}. The least stock first.'
    // A new answer makes the form anew, so that a change is not left in its field to be sent again.
    key data.products {
      form method=post action="?{data.query}&/stock" {@attach enhance()} {
        div.scroll {
          table {
            thead > tr {
              th scope=col 'Product'
              th scope=col 'SKU'
              th scope=col 'Price'
              th scope=col 'Stock'
              th scope=col 'Change by'
            }
            each data.products.items as product (product.id) {
              tbody {
                each product.variants as variant, i (variant.id) {
                  tr {
                    if i === 0 {
                      th scope=rowgroup rowspan={product.variants.length} {
                        a href="/admin/products/{product.id}" '{product.name}'
                        small '{product.category.name}'
                        if !product.published {
                          small 'Not published'
                        }
                      }
                    }
                    td '{variant.sku}'
                    td '{formatMoney(variant.price, currency)}'
                    td '{variant.stock}'
                    td {
                      input(
                        type=number
                        step=1
                        name="by:{variant.id}"
                        aria-label="Change the stock of {variant.sku} by"
                        value={form?.stock?.[variant.id] ?? ''}
                      )
                    }
                  }
                }
              }
            }
          }
        }
        button 'Change the stock'
      }
    }
  } else {
    p 'No products to show.'
  }
  if data.more {
    p > a href={data.more} 'More'
  }
</template>
