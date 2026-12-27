<script lang="ts">
  import { enhance } from '$app/forms'
  import ProductFields from '#lib/admin/ProductFields.svelte'
  import Refused from '#lib/admin/Refused.svelte'
  import type { PageProps } from './$types'

  let { data, form }: PageProps = $props()
</script>

<template lang="braceml">
  svelte:head > title 'New product | Admin | Hino Store'
  h1 'New product'
  if form?.message {
    Refused message={form.message} issues={form.issues}
  }
  form.wide method=post {@attach enhance()} {
    ProductFields(
      values={form?.values ?? data.empty}
      categories={data.categories}
      currency={data.layout.currency}
      issues={form?.issues}
    )
    button 'Create the product'
  }
</template>
