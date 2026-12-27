<script lang="ts">
  import { page } from '$app/state'
  import { firstPage, nextPage, type readFilters, SORTS } from './filters.ts'
  import ProductCard from './ProductCard.svelte'
  import type { CardPage } from './types.ts'

  // The filters, the cards and the link to the next page, for the catalogue and a category.
  let {
    products,
    typed,
    problems,
    currency,
    words = true,
  }: {
    products: CardPage | null | undefined
    typed: ReturnType<typeof readFilters>['typed']
    problems: string[]
    currency: string
    /** False where the page has a search box of its own. */
    words?: boolean
  } = $props()
</script>

<template lang="braceml">
  form.filters method=get role=search aria-label="Filter the products" {
    if words {
      label {
        'Words'
        input type=search name=q value={typed.text}
      }
    } else {
      input type=hidden name=q value={typed.text}
    }
    label {
      'Price from'
      input inputmode=decimal name=min value={typed.min}
    }
    label {
      'Price to'
      input inputmode=decimal name=max value={typed.max}
    }
    label {
      'Rating'
      select name=rating {
        option value="" 'Any'
        each [4, 3, 2] as n {
          option value={n} selected={typed.rating === String(n)} '{n} stars or more'
        }
      }
    }
    label.check {
      input type=checkbox name=stock value=1 checked={typed.stock}
      span 'In stock'
    }
    label {
      'Sort'
      select name=sort {
        each SORTS as sort (sort.value) {
          option value={sort.value} selected={typed.sort === sort.value} '{sort.label}'
        }
      }
    }
    button 'Show'
  }
  each problems as problem {
    p.problem role=alert '{problem}'
  }
  if !products || products.items.length === 0 {
    p 'No product matches.'
  } else {
    if products.total !== undefined {
      p.quiet role=status '{products.total} products'
    }
    ul.cards {
      each products.items as product (product.id) {
        li > ProductCard product={product} currency={currency} heading=h2
      }
    }
  }
  p {
    if page.url.searchParams.has('after') {
      a href={firstPage(page.url.search)} 'First page'
      ' '
    }
    if products?.next {
      a href={nextPage(page.url.search, products.next)} rel=next 'More'
    }
  }
</template>
