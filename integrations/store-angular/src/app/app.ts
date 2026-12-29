import { Component } from '@angular/core';
import { $derived } from '@re-runes/angular';
import { Header } from './components/header';
import { NotFound } from './components/waiting';
import { AccountPage } from './pages/account-page';
import { AdminOrderPage, AdminOrdersPage } from './pages/admin/order-pages';
import { AdminProductPage, NewProductPage } from './pages/admin/product-pages';
import { StockPage } from './pages/admin/stock-page';
import { CartPage } from './pages/cart-page';
import { CheckoutPage } from './pages/checkout-page';
import { HomePage } from './pages/home-page';
import { CategoryPage, ProductsPage, SearchPage } from './pages/list-pages';
import { OrderPage } from './pages/order-page';
import { ProductPage } from './pages/product-page';
import { SignInPage, SignUpPage } from './pages/sign-pages';
import { shop } from 'store-client/shop.rune';
import type { Router } from 'store-client/router.rune';

const fixed = [
  '/',
  '/products',
  '/search',
  '/cart',
  '/checkout',
  '/account',
  '/sign-in',
  '/sign-up',
  '/admin',
  '/admin/orders',
  '/admin/products/new',
];

/** Which page the address names, and for which thing. */
function pageFor(router: Router): { name: string; of: string } {
  const { pathname } = router.url;
  if (fixed.includes(pathname)) return { name: pathname, of: '' };
  const parts = [
    ['product', '/products/'],
    ['category', '/categories/'],
    ['order', '/account/orders/'],
    ['admin-product', '/admin/products/'],
    ['admin-order', '/admin/orders/'],
  ] as const;
  for (const [name, prefix] of parts) {
    const of = router.match(prefix);
    if (of !== undefined) return { name, of };
  }
  return { name: 'none', of: '' };
}

const isOurs = (url: URL) => url.origin === window.location.origin && !url.pathname.startsWith('/api/');

@Component({
  selector: 'app-root',
  imports: [
    AccountPage,
    AdminOrderPage,
    AdminOrdersPage,
    AdminProductPage,
    CartPage,
    CategoryPage,
    CheckoutPage,
    Header,
    HomePage,
    NewProductPage,
    NotFound,
    OrderPage,
    ProductPage,
    ProductsPage,
    SearchPage,
    SignInPage,
    SignUpPage,
    StockPage,
  ],
  host: { style: 'display: contents', '(click)': 'follow($event)', '(submit)': 'ask($event)' },
  template: `
    <app-header />
    <main>
      <!-- A new page for another thing, so that nothing typed and no message of the last one stays. -->
      @for (of of [page.of]; track of) {
        @switch (page.name) {
          @case ('/') { <app-home-page /> }
          @case ('/products') { <app-products-page /> }
          @case ('/search') { <app-search-page /> }
          @case ('/cart') { <app-cart-page /> }
          @case ('/checkout') { <app-checkout-page /> }
          @case ('/account') { <app-account-page /> }
          @case ('/sign-in') { <app-sign-in-page /> }
          @case ('/sign-up') { <app-sign-up-page /> }
          @case ('/admin') { <app-stock-page /> }
          @case ('/admin/orders') { <app-admin-orders-page /> }
          @case ('/admin/products/new') { <app-new-product-page /> }
          @case ('product') { <app-product-page [slug]="of" /> }
          @case ('category') { <app-category-page [slug]="of" /> }
          @case ('order') { <app-order-page [id]="of" /> }
          @case ('admin-product') { <app-admin-product-page [id]="of" /> }
          @case ('admin-order') { <app-admin-order-page [id]="of" /> }
          @default { <app-not-found message="Not Found" /> }
        }
      }
    </main>
    <footer class="site">
      <p>A sample store made with Hino, Angular and re-runes. Nothing is for sale.</p>
    </footer>
  `,
})
export class App {
  page = $derived(pageFor(shop.router));

  /** Links are plain `<a>`: a click on one of the shop's own changes the address and loads nothing. */
  follow(event: MouseEvent) {
    const link = (event.target as Element).closest('a');
    const other = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (!link || other || event.defaultPrevented || link.target || !isOurs(new URL(link.href))) return;
    event.preventDefault();
    shop.router.go(link.href);
  }

  /** The same for a form that asks (`method=get`): what was typed becomes the address. */
  ask(event: Event) {
    const form = event.target as HTMLFormElement;
    if (event.defaultPrevented || form.method !== 'get') return;
    event.preventDefault();
    const url = new URL(form.action);
    url.search = new URLSearchParams(new FormData(form) as unknown as Record<string, string>).toString();
    shop.router.go(url.href);
  }
}
