<script lang="ts">
  import { enhance } from '$app/forms'
  import { formatDate, formatMoney, formatOptions, formatRating } from '#lib/shop/format.ts'
  import { issueAt, keepTyped } from '#lib/shop/forms.ts'
  import ProductCard from '#lib/shop/ProductCard.svelte'
  import '#lib/styles/shop.css'
  import type { PageProps } from './$types'

  let { data, form }: PageProps = $props()
  let currency = $derived(data.layout.currency)
  let product = $derived(data.product)
  let reviews = $derived(data.reviews?.items ?? [])
  let next = $derived(data.reviews?.next)
  // The variant that the form starts with: the one that was chosen, or the first in stock.
  let chosen = $derived(
    form?.typed?.variantId ?? product.variants.find((variant) => variant.stock > 0)?.id,
  )
  let ratingProblem = $derived(issueAt(form?.issues, 'input.rating'))
  let titleProblem = $derived(issueAt(form?.issues, 'input.title'))
  let textProblem = $derived(issueAt(form?.issues, 'input.text'))
  // The sign-in comes back to the path in `next`.
  let signIn = $derived(`/sign-in?next=${encodeURIComponent(`/products/${product.slug}`)}`)

  /** The address of the next reviews, with the same stars. */
  const older = (after: string) =>
    `?${new URLSearchParams({ ...(data.stars && { stars: String(data.stars) }), after })}#reviews`
</script>

<template lang="braceml">
  svelte:head > title '{product.name} - Hino Store'
  nav.crumbs aria-label="You are here" {
    ol {
      li > a href="/products" 'All products'
      if product.category.parent {
        li > a href="/categories/{product.category.parent.slug}" '{product.category.parent.name}'
      }
      li > a href="/categories/{product.category.slug}" '{product.category.name}'
    }
  }
  div.product {
    div {
      if product.photos.length === 0 {
        div.no-photo 'No photo'
      } else {
        ul.photos {
          each product.photos as photo (photo.id) {
            li > img src={photo.url} alt={photo.alt} width={photo.width} height={photo.height}
          }
        }
      }
    }
    div {
      if product.badge {
        span.badge '{product.badge}'
      }
      h1 '{product.name}'
      if product.rating !== null {
        p > a href="#reviews" '{formatRating(product.rating)}, {product.reviewCount} reviews'
      }
      p 'from {formatMoney(product.priceFrom, currency)}'
      p '{product.description}'

      if data.added {
        p.notice role=status 'It is in your cart. <a href="/cart">Go to the cart</a>'
      }
      if form?.of === 'add' {
        div.problem role=alert {
          p '{form.message}'
          each form.issues ?? [] as issue {
            p '{issue.message}'
          }
        }
      }
      form method=post action="?/add" {@attach enhance(keepTyped)} {
        fieldset.variants {
          legend 'Variant'
          each product.variants as variant (variant.id) {
            label {
              input(
                type=radio
                name=variantId
                value={variant.id}
                required
                disabled={variant.stock === 0}
                checked={variant.id === chosen}
              )
              span '{formatOptions(variant.options) || 'Standard'}'
              strong '{formatMoney(variant.price, currency)}'
              if variant.stock === 0 {
                span.quiet 'Sold out'
              } else if variant.stock <= 5 {
                span.quiet 'Only {variant.stock} left'
              } else {
                span.quiet 'In stock'
              }
            }
          }
        }
        if product.inStock {
          div.inline {
            label {
              'Quantity'
              input type=number name=quantity min=1 max=999 required value={form?.typed?.quantity ?? 1}
            }
            button 'Add to cart'
          }
        } else {
          p 'This product is sold out.'
        }
      }
    }
  }

  section#reviews aria-labelledby=reviews-title {
    h2#reviews-title 'Reviews ({product.reviewCount})'
    if data.reviewed {
      p.notice role=status 'Thank you. Your review is saved.'
    }
    if product.reviewCount > 0 {
      form.inline method=get action="#reviews" {
        label {
          'Stars'
          select name=stars {
            option value="" 'All'
            each [5, 4, 3, 2] as n {
              option value={n} selected={data.stars === n} '{n === 5 ? '5' : `${n} or more`}'
            }
          }
        }
        button.second 'Show'
      }
    }
    if reviews.length === 0 {
      p 'There are no reviews to show.'
    }
    each reviews as review (review.id) {
      article.review {
        h3 '{review.title}'
        p.quiet '{formatRating(review.rating)}, by {review.author?.name ?? 'a former customer'}, {formatDate(review.createdAt)}'
        if review.text {
          p '{review.text}'
        }
      }
    }
    if next {
      p > a href={older(next)} 'More reviews'
    }
    if data.older {
      p > a href="/products/{product.slug}#reviews" 'Back to the newest reviews'
    }

    h3 'Write a review'
    if data.signedIn {
      if form?.of === 'review' {
        p.problem role=alert '{form.message}'
      }
      if product.viewerCanReview {
        p.quiet 'Who has bought the product can review it, once.'
        // A new form after a review was saved and for another product, so that no text stays in it.
        key product.id + data.reviewed {
          form.fields method=post action="?/review" {@attach enhance(keepTyped)} {
            input type=hidden name=productId value={product.id}
            label {
              'Stars'
              select name=rating required aria-invalid={ratingProblem ? 'true' : undefined} {
                option value="" 'Choose'
                each [5, 4, 3, 2, 1] as n {
                  option value={n} selected={form?.review?.rating === String(n)} '{n}'
                }
              }
            }
            if ratingProblem {
              span.problem '{ratingProblem}'
            }
            label {
              'Title'
              input(
                name=title
                maxlength=120
                required
                value={form?.review?.title ?? ''}
                aria-invalid={titleProblem ? 'true' : undefined}
              )
            }
            if titleProblem {
              span.problem '{titleProblem}'
            }
            label {
              'Your review (not needed)'
              textarea(
                name=text
                maxlength=5000
                value={form?.review?.text ?? ''}
                aria-invalid={textProblem ? 'true' : undefined}
              )
            }
            if textProblem {
              span.problem '{textProblem}'
            }
            button 'Send review'
          }
        }
      } else {
        p 'You can review a product after you have bought it, and only once.'
      }
    } else {
      p > a href={signIn} 'Sign in to write a review'
    }
  }

  if product.related.length > 0 {
    section aria-labelledby=related-title {
      h2#related-title 'Related products'
      ul.cards {
        each product.related as related (related.id) {
          li > ProductCard product={related} currency={currency}
        }
      }
    }
  }
</template>
