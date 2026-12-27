<script lang="ts">
  import { enhance } from '$app/forms'
  import { formatMoney, formatOptions } from '#lib/shop/format.ts'
  import { keepTyped } from '#lib/shop/forms.ts'
  import '#lib/styles/shop.css'
  import type { PageProps } from './$types'

  let { data, form }: PageProps = $props()
  let currency = $derived(data.layout.currency)
  let lines = $derived(data.cart?.lines ?? [])
  let hasProducts = $derived(lines.some((line) => line.__typename === 'ProductLine'))
  let hasProblems = $derived(lines.some((line) => line.__typename === 'ProductLine' && line.problem))
</script>

<template lang="braceml">
  svelte:head > title 'Your cart - Hino Store'
  h1 'Your cart'
  if form?.message {
    div.problem role=alert {
      p '{form.message}'
      each form.issues ?? [] as issue {
        p '{issue.message}'
      }
    }
  }
  if lines.length === 0 {
    p 'Your cart is empty.'
    p > a href="/products" 'Look at the products'
  } else {
    if hasProblems {
      p.problem 'Some lines cannot be ordered as they are. Change the quantity or remove them.'
    }
    form method=post action="?/change" {@attach enhance(keepTyped)} {
      // The first button of a form is the one that the Enter key presses, and it must not be "Remove".
      button.default-submit tabindex=-1 aria-hidden=true 'Update cart'
      ul.lines {
        each lines as line (line.id) {
          li {
            if line.__typename === 'ProductLine' {
              if line.variant.product.photo {
                img.thumb src={line.variant.product.photo.url} alt={line.variant.product.photo.alt} width=96 height=96
              } else {
                span.thumb aria-hidden=true
              }
              div.what {
                a href="/products/{line.variant.product.slug}" '{line.variant.product.name}'
                if line.variant.options.length > 0 {
                  span.quiet '{formatOptions(line.variant.options)}'
                }
                span.quiet '{formatMoney(line.unitPrice, currency)} each'
                if line.problem === 'SOLD_OUT' {
                  strong.problem 'Sold out'
                } else if line.problem === 'NOT_ENOUGH' {
                  strong.problem 'Only {line.variant.stock} left'
                }
              }
              input type=hidden name=line value={line.id}
              label.quantity {
                span 'Quantity <span class="unseen">of {line.variant.product.name} {formatOptions(line.variant.options)}</span>'
                input(
                  type=number
                  name="quantity:{line.id}"
                  min=0
                  max=999
                  required
                  value={form?.typed?.[line.id] ?? line.quantity}
                )
              }
            } else {
              div.what {
                strong 'Voucher {line.code}'
                span.quiet '{line.label}'
              }
            }
            span.amount '{formatMoney(line.total, currency)}'
            button.plain name=drop value={line.id} formnovalidate {
              'Remove <span class="unseen">{line.__typename === 'ProductLine' ? line.variant.product.name : 'the voucher'}</span>'
            }
          }
        }
      }
      if hasProducts {
        button.second 'Update cart'
      }
    }

    form.inline method=post action="?/voucher" {@attach enhance(keepTyped)} {
      label {
        'Voucher code'
        input name=code autocomplete=off required value={form?.code ?? ''}
      }
      button.second 'Apply'
    }

    if data.cart {
      dl.totals {
        dt 'Subtotal'
        dd '{formatMoney(data.cart.subtotal, currency)}'
        if data.cart.total !== data.cart.subtotal {
          dt 'Voucher'
          dd '{formatMoney(data.cart.total - data.cart.subtotal, currency)}'
        }
        dt.total 'Total'
        dd.total#total '{formatMoney(data.cart.total, currency)}'
      }
    }
    if hasProducts {
      p > a.button href="/checkout" 'Go to checkout'
    }
  }
</template>
