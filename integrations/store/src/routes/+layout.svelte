<script lang="ts">
  import { page } from '$app/state'
  import '../app.css'
  import type { LayoutProps } from './$types'

  let { data, children }: LayoutProps = $props()
  let layout = $derived(data.layout)
</script>

<template lang="braceml">
  header.site {
    a.name href="/" 'Hino Store'
    form.search action="/" method=get role=search {
      input type=search name=q aria-label="Search the store" value={page.url.searchParams.get('q') ?? ''}
      button 'Search'
    }
    div.account {
      if layout.viewer {
        span#viewer '{layout.viewer.name}'
      } else {
        a href="/sign-in" 'Sign in'
      }
      a#cart href="/cart" 'Cart ({layout.cart?.itemCount ?? 0})'
    }
    nav aria-label="Categories" {
      ul {
        each layout.categories as category (category.slug) {
          li {
            a href="/?category={category.slug}" '{category.name}'
          }
        }
      }
    }
  }
  main {
    @render children()
  }
  footer.site {
    p 'A sample store made with Hino, SvelteKit and BraceML. Nothing is for sale.'
  }
</template>
