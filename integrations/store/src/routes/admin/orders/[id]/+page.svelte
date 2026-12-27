<script lang="ts">
  import { enhance } from '$app/forms'
  import OrderView from '#lib/account/OrderView.svelte'
  import type { PageProps } from './$types'

  let { data, form }: PageProps = $props()
  let order = $derived(data.order)
</script>

<template lang="braceml">
  svelte:head > title 'Order | Admin | Hino Store'
  p > a href="/admin/orders" 'Back to the orders'
  h1 'Order {order.id.slice(0, 8)}'
  if data.done === 'shipped' && !form {
    p.done role=status 'The order was shipped.'
  }
  if form?.message {
    p.problem role=alert '{form.message}'
  }
  p {
    'Customer: '
    strong '{order.customer.name}'
    ' ({order.customer.email})'
  }
  if order.status === 'PAID' {
    form method=post action="?/ship" {@attach enhance()} {
      button 'Ship the order'
    }
  }
  OrderView order={order} currency={data.layout.currency}
</template>
