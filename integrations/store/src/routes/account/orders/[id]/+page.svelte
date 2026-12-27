<script lang="ts">
  import { enhance } from '$app/forms'
  import { invalidate } from '$app/navigation'
  import Field from '#lib/account/Field.svelte'
  import OrderView from '#lib/account/OrderView.svelte'
  import type { PageProps } from './$types'

  let { data, form }: PageProps = $props()
  let order = $derived(data.order)
  let open = $derived(order.status === 'PENDING' && order.payment?.status === 'OPEN')

  // With JavaScript the page asks again until the payment has ended. Without it, there is a link.
  $effect(() => {
    if (!open || !order) return
    const timer = setTimeout(() => invalidate('store:order'), 1500)
    return () => clearTimeout(timer)
  })
</script>

<template lang="braceml">
  svelte:head > title 'Your order | Hino Store'
  p > a href="/account" 'Back to your account'
  h1 'Order {order.id.slice(0, 8)}'
  if data.payment === 'failed' && order.status === 'PENDING' {
    p.problem role=alert 'The payment did not go through. The order is kept: you can pay again below.'
  }
  if form?.message {
    p.problem role=alert '{form.message}'
  }
  OrderView order={order} currency={data.layout.currency}
  if order.status === 'PENDING' {
    section aria-labelledby=pay {
      h2 id=pay 'Pay or cancel'
      if open {
        p role=status {
          'A payment is being processed. '
          a href="/account/orders/{order.id}" data-sveltekit-reload 'Check again'
        }
      }
      div.actions {
        form.fields method=post action="?/pay" {@attach enhance()} {
          Field(
            label="Payment token"
            name=paymentToken
            required
            autocomplete=off
            hint="The payment is faked: pays is paid, fails fails later, anything else is refused at once."
            value={form?.paymentToken ?? ''}
          )
          button 'Pay again'
        }
        form method=post action="?/cancel" {@attach enhance()} {
          button 'Cancel the order'
        }
      }
    }
  }
</template>
