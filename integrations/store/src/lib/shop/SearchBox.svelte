<script lang="ts">
  import { afterNavigate } from '$app/navigation'
  import type { Suggested } from './types.ts'
  import '../styles/shop.css'

  // A plain form to `/search`. With JavaScript it suggests products and categories while somebody types.
  let { value = '' }: { value?: string } = $props()

  let found = $state<Suggested>([])
  let timer: ReturnType<typeof setTimeout> | undefined
  let asked: AbortController | undefined

  function close() {
    clearTimeout(timer)
    asked?.abort()
    found = []
  }

  function typing(event: Event & { currentTarget: HTMLInputElement }) {
    const text = event.currentTarget.value.trim()
    close()
    if (text.length < 2) return
    timer = setTimeout(async () => {
      asked = new AbortController()
      try {
        const response = await fetch(`/search/suggest?${new URLSearchParams({ q: text })}`, {
          signal: asked.signal,
        })
        if (response.ok) found = await response.json()
      } catch {
        // Given up for a newer text, or offline: the form works all the same.
      }
    }, 200)
  }

  afterNavigate(close)
</script>

<template lang="braceml">
  div.suggest {
    form action="/search" method=get role=search {
      label {
        'Search the store'
        input(
          type=search
          name=q
          autocomplete=off
          value={value}
          oninput={typing}
          onkeydown={(event) => event.key === 'Escape' && close()}
        )
      }
      button 'Search'
    }
    p.unseen role=status '{found.length > 0 ? `${found.length} suggestions below` : ''}'
    if found.length > 0 {
      ul.suggestions {
        each found as suggestion (`${suggestion.__typename} ${suggestion.slug}`) {
          li {
            if suggestion.__typename === 'Product' {
              a href="/products/{suggestion.slug}" '{suggestion.name}'
            } else {
              a href="/categories/{suggestion.slug}" '{suggestion.name} <span class="quiet">(category)</span>'
            }
          }
        }
      }
    }
  }
</template>
