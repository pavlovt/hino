<script lang="ts">
  import { enhance } from '$app/forms'
  import type { FullAutoFill } from 'svelte/elements'
  import { formatMoney, formatOptions } from '#lib/shop/format.ts'
  import { issueAt, keepTyped } from '#lib/shop/forms.ts'
  import '#lib/styles/shop.css'
  import type { PageProps } from './$types'

  let { data, form }: PageProps = $props()
  let currency = $derived(data.layout.currency)
  let lines = $derived(data.cart?.lines ?? [])
  let hasProducts = $derived(lines.some((line) => line.__typename === 'ProductLine'))
  // The products that the store cannot deliver as they are in the cart.
  let short = $derived(
    lines.flatMap((line) =>
      line.__typename === 'ProductLine' && line.problem ? [line.variant.product.name] : [],
    ),
  )
  let kept = $derived(data.viewer.lastAddress)
  const problemOf = (name: string) => issueAt(form?.issues, `input.address.${name}`)
  let countryProblem = $derived(issueAt(form?.issues, 'input.address.country'))
  let noteProblem = $derived(issueAt(form?.issues, 'input.note'))
</script>

<template lang="braceml">
  svelte:head > title 'Checkout - Hino Store'
  h1 'Checkout'
  if form?.message {
    div.problem role=alert {
      if form.reason === 'TOTAL_CHANGED' && data.cart {
        p 'The total has changed since you saw it. It is now {formatMoney(data.cart.total, currency)}. Look at the order and send it again.'
      } else if form.reason === 'SOLD_OUT' && short.length > 0 {
        p 'Nothing was ordered. Not available in this quantity: {short.join(', ')}.'
        p > a href="/cart" 'Change the cart'
      } else {
        p '{form.message}'
      }
    }
  }
  if !hasProducts {
    p 'Your cart is empty.'
    p > a href="/products" 'Look at the products'
  } else {
    section aria-labelledby=order-title {
      h2#order-title 'Your order'
      ul.lines {
        each lines as line (line.id) {
          li {
            if line.__typename === 'ProductLine' {
              div.what {
                span '{line.quantity} x {line.variant.product.name}'
                if line.variant.options.length > 0 {
                  span.quiet '{formatOptions(line.variant.options)}'
                }
                if line.problem === 'SOLD_OUT' {
                  strong.problem 'Sold out'
                } else if line.problem === 'NOT_ENOUGH' {
                  strong.problem 'Not that many left'
                }
              }
            } else {
              div.what > span 'Voucher {line.code}: {line.label}'
            }
            span.amount '{formatMoney(line.total, currency)}'
          }
        }
      }
      if data.cart {
        dl.totals {
          dt 'Subtotal'
          dd '{formatMoney(data.cart.subtotal, currency)}'
          dt.total 'Total'
          dd.total#total '{formatMoney(data.cart.total, currency)}'
        }
      }
      p > a href="/cart" 'Change the cart'
    }

    snippet field(name: 'name' | 'street' | 'extra' | 'postcode' | 'city', label: string, autocomplete: FullAutoFill, value: string) {
      label {
        span '{label}'
        input(
          name={name}
          autocomplete={autocomplete}
          required={name !== 'extra'}
          value={value}
          aria-invalid={problemOf(name) ? 'true' : undefined}
          aria-describedby={problemOf(name) ? `${name}-error` : undefined}
        )
      }
      if problemOf(name) {
        span.error id="{name}-error" '{problemOf(name)}'
      }
    }

    form.checkout method=post {@attach enhance(keepTyped)} {
      input type=hidden name=expectedTotal value={data.cart?.total}
      fieldset {
        legend 'Address'
        @render field('name', 'Name', 'shipping name', form?.typed?.name ?? kept?.name ?? data.viewer.name)
        @render field('street', 'Street and number', 'shipping address-line1', form?.typed?.street ?? kept?.street ?? '')
        @render field('extra', 'Floor or flat (not needed)', 'shipping address-line2', form?.typed?.extra ?? kept?.extra ?? '')
        @render field('postcode', 'Postcode', 'shipping postal-code', form?.typed?.postcode ?? kept?.postcode ?? '')
        @render field('city', 'City', 'shipping address-level2', form?.typed?.city ?? kept?.city ?? '')
        label {
          span 'Country, two letters such as BG'
          input(
            name=country
            autocomplete="shipping country"
            required
            minlength=2
            maxlength=2
            value={form?.typed?.country ?? kept?.country ?? ''}
            aria-invalid={countryProblem ? 'true' : undefined}
            aria-describedby={countryProblem ? 'country-error' : undefined}
          )
        }
        if countryProblem {
          span.error#country-error '{countryProblem}'
        }
        label.check {
          input type=checkbox name=keepAddress checked={form?.typed?.keepAddress ?? true}
          span 'Start the next checkout with this address'
        }
      }
      fieldset {
        legend 'Payment'
        label {
          span 'Payment token'
          input(
            name=paymentToken
            autocomplete=off
            required
            aria-describedby=token-hint
            value={form?.typed?.paymentToken ?? ''}
          )
        }
        p.quiet#token-hint 'The payment is faked. <code>pays</code> is paid a moment later, <code>fails</code> starts and then fails, and anything else is refused at once.'
      }
      fieldset {
        legend 'Note'
        label {
          span 'For the store (not needed)'
          textarea name=note maxlength=1000 value={form?.typed?.note ?? ''}
        }
        if noteProblem {
          span.error '{noteProblem}'
        }
      }
      button 'Order and pay {data.cart ? formatMoney(data.cart.total, currency) : ''}'
    }
  }
</template>
