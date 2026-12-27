<script lang="ts">
  import { formatDateTime, formatMoney } from '#lib/shop/format.ts'
  import StateFilter from '#lib/account/StateFilter.svelte'
  import { stateNames } from '#lib/account/states.ts'
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
  let currency = $derived(data.layout.currency)
</script>

<template lang="braceml">
  svelte:head > title 'Orders | Admin | Hino Store'
  h1 'Orders'
  p {
    a href="/admin/orders?status=PENDING" 'Waiting for payment: {data.unpaid}'
    ' | '
    a href="/admin/orders?status=PAID" 'To be shipped: {data.toShip}'
  }
  StateFilter chosen={data.status}
  if data.orders && data.orders.items.length > 0 {
    div.scroll {
      table {
        thead > tr {
          th scope=col 'Order'
          th scope=col 'Customer'
          th scope=col 'State'
          th scope=col 'Total'
        }
        tbody {
          each data.orders.items as order (order.id) {
            tr {
              th scope=row {
                a href="/admin/orders/{order.id}" 'Order {order.id.slice(0, 8)} of {formatDateTime(order.placedAt)}'
              }
              td '{order.customer.name}'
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
