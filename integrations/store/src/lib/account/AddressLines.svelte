<script lang="ts">
  import type { orderDetails } from '#lib/operations/orders.ts'

  type Answer = Awaited<ReturnType<typeof orderDetails>>
  type Address = NonNullable<NonNullable<Answer['viewer']>['order']>['address']

  let { address }: { address: Address } = $props()
</script>

<template lang="braceml">
  address {
    span '{address.name}'
    span '{address.street}'
    if address.extra {
      span '{address.extra}'
    }
    span '{address.postcode} {address.city}'
    span '{address.country}'
  }
</template>
