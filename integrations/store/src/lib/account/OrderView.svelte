<script lang="ts">
  import type { orderDetails } from '#lib/operations/orders.ts'
  import AddressLines from './AddressLines.svelte'
  import { dateTime, money } from './format.ts'
  import { paymentNames, stateNames } from './states.ts'

  // The order of the admin asks for the same fields, and the customer beside them.
  type Answer = Awaited<ReturnType<typeof orderDetails>>
  type Order = NonNullable<NonNullable<Answer['viewer']>['order']>

  let { order, currency }: { order: Order; currency: string } = $props()
</script>

<template lang="braceml">
  dl.facts {
    dt 'State'
    dd '{stateNames[order.status]}'
    dt 'Placed'
    dd > time datetime={order.placedAt} '{dateTime(order.placedAt)} UTC'
    if order.payment {
      dt 'Payment'
      dd '{paymentNames[order.payment.status]}, {money(order.payment.amount, currency)}'
    }
    if order.note {
      dt 'Note'
      dd '{order.note}'
    }
  }
  h2 'Items'
  div.scroll {
    table {
      thead > tr {
        th scope=col 'Item'
        th scope=col 'Quantity'
        th scope=col 'Price'
        th scope=col 'Total'
      }
      tbody {
        each order.items as item (item.id) {
          tr {
            th scope=row {
              if item.product {
                a href="/products/{item.product.slug}" '{item.name}'
              } else {
                span '{item.name}'
              }
              each item.options as option (option.name) {
                small '{option.name}: {option.value}'
              }
            }
            td '{item.quantity}'
            td '{money(item.unitPrice, currency)}'
            td '{money(item.total, currency)}'
          }
        }
      }
      tfoot {
        if order.discount !== 0 {
          tr {
            th scope=row colspan={3} 'Discount'
            td '{money(order.discount, currency)}'
          }
        }
        tr {
          th scope=row colspan={3} 'Total'
          td '{money(order.total, currency)}'
        }
      }
    }
  }
  h2 'Delivery address'
  AddressLines address={order.address}
  h2 'History'
  ol {
    each order.history as event {
      li '{stateNames[event.status]}: {dateTime(event.at)} UTC'
    }
  }
</template>
