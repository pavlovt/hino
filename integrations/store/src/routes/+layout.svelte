<script lang="ts">
  import { enhance } from '$app/forms'
  import { page } from '$app/state'
  import SearchBox from '#lib/shop/SearchBox.svelte'
  import '../app.css'
  import type { LayoutProps } from './$types'

  let { data, children }: LayoutProps = $props()
  let layout = $derived(data.layout)
</script>

<template lang="braceml">
  header.site {
    a.name href="/" 'Hino Store'
    SearchBox value={page.url.searchParams.get('q') ?? ''}
    div.account {
      if layout.viewer {
        a#viewer href="/account" '{layout.viewer.name}'
        if layout.viewer.role === 'ADMIN' {
          a href="/admin" 'Admin'
        }
        form method=post action="/sign-out" {@attach enhance()} {
          button 'Sign out'
        }
      } else {
        a href="/sign-in" 'Sign in'
      }
      a#cart href="/cart" 'Cart ({layout.cart?.itemCount ?? 0})'
    }
    nav aria-label="Categories" {
      ul {
        each layout.categories as category (category.slug) {
          li {
            a href="/categories/{category.slug}" '{category.name}'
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
