<script lang="ts">
  import AddressLines from '#lib/account/AddressLines.svelte'
  import { formatDateTime, formatMoney } from '#lib/shop/format.ts'
  import StateFilter from '#lib/account/StateFilter.svelte'
  import { stateNames } from '#lib/account/states.ts'
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
  let currency = $derived(data.layout.currency)
  type Items = NonNullable<PageProps['data']['orders']>['items'][number]['items']
  const inShort = (items: Items) => items.map((item) => `${item.quantity} x ${item.name}`).join(', ')
</script>

<template lang="braceml">
  svelte:head > title 'Your account | Hino Store'
  h1 'Your account'
  p {
    'Signed in as '
    strong '{data.customer.name}'
    ' ({data.customer.email}).'
  }
  h2 'Kept address'
  if data.customer.lastAddress {
    AddressLines address={data.customer.lastAddress}
  } else {
    p 'No address is kept yet. The checkout can keep one.'
  }
  h2 'Orders'
  StateFilter chosen={data.status}
  if data.orders && data.orders.items.length > 0 {
    p.quiet 'Orders found: {data.orders.total}'
    div.scroll {
      table {
        thead > tr {
          th scope=col 'Order'
          th scope=col 'Items'
          th scope=col 'State'
          th scope=col 'Total'
        }
        tbody {
          each data.orders.items as order (order.id) {
            tr {
              th scope=row {
                a href="/account/orders/{order.id}" 'Order {order.id.slice(0, 8)} of {formatDateTime(order.placedAt)}'
              }
              td '{inShort(order.items)}'
              td '{stateNames[order.status]}'
              td '{formatMoney(order.total, currency)}'
            }
          }
        }
      }
    }
  } else {
    p 'No orders to show.'
  }
  if data.more {
    p > a href={data.more} 'More'
  }
</template>
