<script setup lang="ts">
import { $derived } from '@re-runes/vue';
import type { Component } from 'vue';
import Header from './components/Header.vue';
import NotFound from './components/NotFound.vue';
import AccountPage from './pages/AccountPage.vue';
import AdminOrderPage from './pages/admin/OrderPage.vue';
import AdminOrdersPage from './pages/admin/OrdersPage.vue';
import NewProductPage from './pages/admin/NewProductPage.vue';
import AdminProductPage from './pages/admin/ProductPage.vue';
import StockPage from './pages/admin/StockPage.vue';
import CartPage from './pages/CartPage.vue';
import CategoryPage from './pages/CategoryPage.vue';
import CheckoutPage from './pages/CheckoutPage.vue';
import HomePage from './pages/HomePage.vue';
import OrderPage from './pages/OrderPage.vue';
import ProductPage from './pages/ProductPage.vue';
import ProductsPage from './pages/ProductsPage.vue';
import SearchPage from './pages/SearchPage.vue';
import SignInPage from './pages/SignInPage.vue';
import SignUpPage from './pages/SignUpPage.vue';
import { shop } from 'store-client/shop.rune';

const pages: Record<string, Component> = {
  '/': HomePage,
  '/products': ProductsPage,
  '/search': SearchPage,
  '/cart': CartPage,
  '/checkout': CheckoutPage,
  '/account': AccountPage,
  '/sign-in': SignInPage,
  '/sign-up': SignUpPage,
  '/admin': StockPage,
  '/admin/orders': AdminOrdersPage,
  '/admin/products/new': NewProductPage,
};

/** The pages with a part of the address in them: the component, and the name of its prop. */
const named: [prefix: string, page: Component, prop: string][] = [
  ['/products/', ProductPage, 'slug'],
  ['/categories/', CategoryPage, 'slug'],
  ['/account/orders/', OrderPage, 'id'],
  ['/admin/products/', AdminProductPage, 'id'],
  ['/admin/orders/', AdminOrderPage, 'id'],
];

const { router } = shop;

const page = $derived.by((): { is: Component; props?: Record<string, string>; message?: string } => {
  const found = pages[router.url.pathname];
  if (found) return { is: found };
  for (const [prefix, is, prop] of named) {
    const value = router.match(prefix);
    if (value !== undefined) return { is, props: { [prop]: value } };
  }
  return { is: NotFound, props: { message: 'Not Found' } };
});

const isOurs = (url: URL) => url.origin === window.location.origin && !url.pathname.startsWith('/api/');

/** Links are plain `<a>`: a click on one of the shop's own changes the address and loads nothing. */
function follow(event: MouseEvent) {
  const link = (event.target as Element).closest('a');
  const other = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  if (!link || other || event.defaultPrevented || link.target || !isOurs(new URL(link.href))) return;
  event.preventDefault();
  router.go(link.href);
}

/** The same for a form that asks (`method=get`): what was typed becomes the address. */
function ask(event: Event) {
  const form = event.target as HTMLFormElement;
  if (event.defaultPrevented || form.method !== 'get') return;
  event.preventDefault();
  const url = new URL(form.action);
  url.search = new URLSearchParams(new FormData(form) as unknown as Record<string, string>).toString();
  router.go(url.href);
}
</script>

<template>
  <div style="display: contents" @click="follow" @submit="ask">
    <Header />
    <main>
      <!-- A new page for another address, so that nothing typed and no message of the last one stays. -->
      <component :is="page.is" :key="router.url.pathname" v-bind="page.props" />
    </main>
    <footer class="site">
      <p>A sample store made with Hino, Vue and re-runes. Nothing is for sale.</p>
    </footer>
  </div>
</template>
