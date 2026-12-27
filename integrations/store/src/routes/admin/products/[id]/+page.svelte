<script lang="ts">
  import { enhance } from '$app/forms'
  import Field from '#lib/account/Field.svelte'
  import ProductFields from '#lib/admin/ProductFields.svelte'
  import { valuesOf } from '#lib/admin/product-form.ts'
  import Refused from '#lib/admin/Refused.svelte'
  import type { PageProps } from './$types'
  import type { StockEvent } from './stock/+server.ts'

  let { data, form }: PageProps = $props()
  let product = $derived(data.product)
  let id = $derived(data.product.id)

  // What was typed comes back after a refusal. Variants that were saved are read from the product again.
  let values = $derived.by(() => {
    const saved = valuesOf(product)
    if (!form?.values) return saved
    return form.values.variants.length > 0 ? form.values : { ...form.values, variants: saved.variants }
  })

  const done = {
    created: 'The product was created.',
    saved: 'The product was saved.',
    stock: 'The stock was changed.',
    photo: 'The photo was added.',
    removed: 'The photo was removed.',
  }
  let message = $derived(Object.entries(done).find(([name]) => name === data.done)?.[1])

  // With JavaScript the stock follows the orders of others. Without it, it is that of the last load.
  let live = $state<Record<string, number>>({})
  $effect(() => {
    const source = new EventSource(`/admin/products/${encodeURIComponent(id)}/stock`)
    source.onmessage = (event) => {
      const variants: StockEvent = JSON.parse(event.data)
      live = Object.fromEntries(variants.map((variant) => [variant.id, variant.stock]))
    }
    source.onerror = () => {
      live = {}
    }
    return () => source.close()
  })
</script>

<template lang="braceml">
  svelte:head > title '{product.name} | Admin | Hino Store'
  h1 '{product.name}'
  if product.published {
    p > a href="/products/{product.slug}" 'See it in the store'
  } else {
    p.quiet 'Not published: only an admin sees it.'
  }
  if message && !form {
    p.done role=status '{message}'
  }
  if form?.message {
    Refused message={form.message} issues={form.issues}
  }

  h2 'Stock'
  key product {
    form method=post action="?/stock" {@attach enhance()} {
      div.scroll {
        table {
          thead > tr {
            th scope=col 'SKU'
            th scope=col 'In stock'
            th scope=col 'Change by'
          }
          tbody {
            each product.variants as variant (variant.id) {
              tr {
                th scope=row '{variant.sku}'
                td > output '{live[variant.id] ?? variant.stock}'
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
      button 'Change the stock'
    }
  }

  h2 'Fields'
  // A new answer makes the form anew. A refusal asks for one too: a half may have been saved.
  key product {
    form.wide(
      method=post
      action="?/save"
      {@attach enhance(() => ({ update }) => update({ reset: false, refreshAll: true }))}
    ) {
      ProductFields(
        values={values}
        categories={data.categories}
        currency={data.layout.currency}
        issues={form?.issues}
        variants={product.variants}
      )
      button 'Save the product'
    }
  }

  h2 'Photos'
  if product.photos.length > 0 {
    ul.photos {
      each product.photos as photo (photo.id) {
        li {
          img src={photo.url} alt={photo.alt}
          form method=post action="?/removePhoto" {@attach enhance()} {
            input type=hidden name=photo value={photo.id}
            button aria-label="Remove the photo: {photo.alt}" 'Remove'
          }
        }
      }
    }
  } else {
    p 'No photo yet.'
  }
  key product {
    form.wide method=post action="?/photo" enctype="multipart/form-data" {@attach enhance()} {
      Field(
        label="What the photo shows"
        name=alt
        required
        maxlength={200}
        value={form?.alt ?? ''}
      )
      Field(
        label="Photo"
        name=photo
        type=file
        required
        accept="image/png,image/jpeg"
        hint="A PNG or a JPEG of 5 MB at most. Eight photos at most."
      )
      button 'Upload'
    }
  }
</template>
