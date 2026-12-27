<script lang="ts">
  import { page } from '$app/state'
  import '#lib/styles/account.css'
  import type { LayoutProps } from './$types'

  let { children }: LayoutProps = $props()
  const pages = [
    { href: '/admin', name: 'Products' },
    { href: '/admin/orders', name: 'Orders' },
    { href: '/admin/products/new', name: 'New product' },
  ]
</script>

<template lang="braceml">
  div.acc {
    nav.subnav aria-label="Admin" {
      ul {
        each pages as link (link.href) {
          li > a href={link.href} aria-current={page.url.pathname === link.href ? 'page' : undefined} '{link.name}'
        }
      }
    }
    @render children()
  }
</template>
